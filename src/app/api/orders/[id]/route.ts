import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getActiveInvoiceForOrder, invoicedLinesChanged, orderLockedMessage } from "@/lib/einvoice/orderLock";
import { getAuthUser } from "@/lib/auth";
import { resolveServiceIds } from "@/lib/serviceCatalog";
import { upsertDirectoryNames } from "@/lib/directories";
import { deductStock, restoreStock, InsufficientStockError } from "@/lib/productStock";
import { getAppSettings, getCustomOrderNoEnabled } from "@/lib/settings";
import { hasPermission } from "@/lib/permissions";
import { isValidPaymentType, flatPaymentOptions } from "@/lib/paymentTypes";
import { syncOrderLedger, LedgerCustomerRequiredError, cariStatusNote, isCariPaidIn, loadOrderLedgerStatuses } from "@/lib/customerLedger";
import { createKasaResolver, InvalidKasaError } from "@/lib/kasalar";
import { logAudit } from "@/lib/auditLog";
import { linkVehicle } from "@/lib/vehicles";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { invalidBody, readJson } from "@/lib/apiBody";

interface EditLineInput {
  id?: number;
  service_name: string;
  supplier?: string | null;
  stock_code?: string | null;
  size_desc?: string | null;
  brand?: string | null;
  model_name?: string | null;
  quantity?: number | null;
  unit_price: number;
  cost_price?: number | null;
  payment_type?: string | null;
  product_id?: number | null;
  kasa_id?: number | null;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "orders.view")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const orderResult = await pool.query(
      // storage_record: bu siparişten "Depoya Al" ile açılmış depo kaydı.
      `SELECT o.*, CASE WHEN $3::boolean THEN (
                SELECT json_build_object('depo_no', s.depo_no, 'adet', s.adet, 'mevsim', s.mevsim, 'teslim_edildi', s.teslim_edildi)
                FROM storage s WHERE s.order_id = o.id AND s.tenant_id = o.tenant_id) END AS storage_record
       FROM orders o WHERE o.id = $1 AND o.tenant_id = $2`,
      [id, user.tenantId, hasPermission(user, "storage.view")]
    );
    if (!orderResult.rows[0]) {
      return NextResponse.json({ error: "Sipariş bulunamadı." }, { status: 404 });
    }

    const [servicesResult, paymentsResult, customOrderNoEnabled] = await Promise.all([
      pool.query(
        `SELECT s.id, os.id AS line_id, s.name, os.unit_price, os.quantity, os.cost_price,
                os.supplier, os.stock_code, os.size_desc, os.brand, os.model_name, os.payment_type, os.product_id, os.kasa_id
         FROM order_services os
         JOIN services s ON os.service_id = s.id
         WHERE os.order_id = $1 AND os.tenant_id = $2
         ORDER BY os.id`,
        [id, user.tenantId]
      ),
      // Parçalı ödeme girişleri (bkz. PATCH) — Excel'den içe aktarılmış eski
      // siparişlerde boş olabilir, o durumda ödeme kırılımı satır bazlı
      // payment_type üzerinden (yukarıdaki services[].payment_type) okunur.
      pool.query(
        "SELECT id, payment_type, amount, kasa_id FROM order_payments WHERE order_id = $1 AND tenant_id = $2 ORDER BY id",
        [id, user.tenantId]
      ),
      // Düzelt ekranının Sipariş No alanını göstermesi/zorunlu kılması için —
      // ayrı bir /api/settings çağrısına gerek kalmadan aynı yanıtta gider.
      getCustomOrderNoEnabled(user.tenantId!),
    ]);

    // Cari kısmının durumu (bkz. cariStatusNote) — ekranda satış anındaki
    // "Cari" korunur, yanına "Nazım Hesap ile kapandı" / "₺X kaldı" eklenir.
    // Sorgu yalnızca siparişte cari tutar olabiliyorsa çalışır (özet "Cari"
    // ya da "Karışık", bir satır ya da ödeme kırılımı "Cari").
    const order = orderResult.rows[0];
    const hasCari = order.payment_type === "Cari" || order.payment_type === "Karışık"
      || servicesResult.rows.some((r) => r.payment_type === "Cari")
      || paymentsResult.rows.some((r) => r.payment_type === "Cari");
    const cariStatus = hasCari
      ? (await loadOrderLedgerStatuses(pool, user.tenantId!, [order.id])).get(order.id)
      : undefined;

    return NextResponse.json({
      ...order, services: servicesResult.rows, payments: paymentsResult.rows,
      custom_order_no_enabled: customOrderNoEnabled,
      cari_note: cariStatusNote(cariStatus),
      // Düzelt ekranı uyarısı için: borca tahsilat düşmüşse ödeme şekli ya
      // da tutar değişikliği tahsilatı sonraki cari siparişe kaydırır.
      cari_paid_in: isCariPaidIn(cariStatus),
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "orders.delete")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const invoice = await getActiveInvoiceForOrder(client, user.tenantId!, id);
      if (invoice) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: orderLockedMessage(invoice) }, { status: 409 });
      }

      // Sipariş tamamen silinmeden önce, stoktan düşülmüş partili satırlar
      // varsa stok geri eklenir.
      const linked = await client.query<{ product_id: number; quantity: number }>(
        "SELECT product_id, quantity FROM order_services WHERE order_id = $1 AND tenant_id = $2 AND product_id IS NOT NULL",
        [id, user.tenantId]
      );
      for (const row of linked.rows) {
        await restoreStock(client, user.tenantId!, row.product_id, row.quantity);
      }

      // Teklif üzerinden açılmış bir siparişse teklif "Kabul Edildi"ye döner
      // ve kilidi açılır — yoksa bağlı siparişi olmayan, düzenlenemeyen ve
      // tekrar dönüştürülemeyen bir teklif kalırdı.
      await client.query(
        "UPDATE quotes SET status = 'KABUL', order_id = NULL, converted_at = NULL, updated_at = NOW() WHERE order_id = $1 AND tenant_id = $2",
        [id, user.tenantId]
      );

      const result = await client.query<{ id: number; plate: string | null; customer_name: string | null }>(
        "DELETE FROM orders WHERE id = $1 AND tenant_id = $2 RETURNING id, plate, customer_name",
        [id, user.tenantId]
      );
      if (result.rowCount === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Sipariş bulunamadı." }, { status: 404 });
      }

      await client.query("COMMIT");
      const deleted = result.rows[0];
      await logAudit({
        tenantId: user.tenantId!, userId: user.userId, username: user.username,
        action: "order.delete", tableName: "orders", recordId: deleted.id,
        detail: `Plaka: ${deleted.plate || "—"}${deleted.customer_name ? `, Müşteri: ${deleted.customer_name}` : ""}`,
      });
      return NextResponse.json({ success: true });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "orders.approve")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { payments, payment_note } = reqBody;
    // Ödeme Notu — ör. "Fatura Edildi" ile kapatırken fatura numarası gibi
    // bir bilgi. Tamamen opsiyonel, kapatma başarısını hiç etkilemez; alan
    // hiç gönderilmediyse (undefined) mevcut değere dokunulmaz.
    const paymentNote = payment_note !== undefined ? (String(payment_note ?? "").trim().slice(0, 500) || null) : undefined;

    // Parçalı ödeme: birden fazla (ödeme tipi, tutar) girişi kabul edilir
    // (ör. 7.000 POS + 15.000 Garanti Hesap) — tek satırlık payment_type
    // yerine order_payments tablosuna kaydedilir, orders.paid_amount bu
    // girişlerin toplamıdır.
    if (!Array.isArray(payments) || payments.length === 0) {
      return NextResponse.json({ error: "En az bir ödeme girişi gereklidir." }, { status: 400 });
    }
    // Migrasyon bootstrap'ı (bkz. schema.sql) her mevcut kullanıcıya bir
    // tenant_id atadığından burada her zaman dolu olur.
    const { payment_types } = await getAppSettings(user.tenantId!);
    const paymentOptions = flatPaymentOptions(payment_types);
    const resolvedPayments: { payment_type: string; amount: number; kasa_id: number | null }[] = [];
    // Parçalı ödemeler genelde aynı tipi (+ Nakit'te aynı kasa_id'yi) paylaşır
    // — tek istek içinde aynı (tip, kasa_id) çifti bir daha sorgulanmasın diye
    // istek başına bir resolver (bkz. src/lib/kasalar.ts: createKasaResolver).
    const resolveKasa = createKasaResolver(pool, user.tenantId!);
    for (const p of payments as { payment_type: string; amount: number; kasa_id?: number | null }[]) {
      if (!p.payment_type || !isValidPaymentType(p.payment_type, paymentOptions)) {
        return NextResponse.json({ error: "Geçersiz ödeme tipi." }, { status: 400 });
      }
      const amt = Number(p.amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        return NextResponse.json({ error: "Geçersiz tutar." }, { status: 400 });
      }
      // kasa_id Nakit'te istemcinin seçtiği kasa, başka bir ödeme tipinde ise
      // (varsa) o tipe Kasaları Yönet'ten bağlı kasa olarak otomatik çözülür
      // (bkz. src/lib/kasalar.ts: resolveKasaId).
      let kasaId: number | null;
      try {
        kasaId = await resolveKasa(p.payment_type, p.kasa_id);
      } catch (err) {
        if (err instanceof InvalidKasaError) return NextResponse.json({ error: err.message }, { status: 400 });
        throw err;
      }
      resolvedPayments.push({ payment_type: p.payment_type, amount: amt, kasa_id: kasaId });
    }

    const totalPaid = resolvedPayments.reduce((sum, p) => sum + p.amount, 0);
    const distinctTypes = Array.from(new Set(resolvedPayments.map((p) => p.payment_type)));
    const summaryType = distinctTypes.length === 1 ? distinctTypes[0] : "Karışık";

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Sipariş satır bazlı FOR UPDATE ile kilitlenip mevcut statüsü kontrol
      // edilir — zaten TAMAMLANDI bir sipariş tekrar kapatılamaz (aksi hâlde
      // API'ye doğrudan istek atılarak mevcut ödeme kaydı sessizce ezilebilirdi;
      // arayüzdeki "Ödeme Al & Kapat" butonu da zaten yalnızca BEKLEMEDE'de görünür).
      const orderCheck = await client.query<{ status: string; total_amount: string; customer_name: string | null; plate: string | null }>(
        "SELECT status, total_amount, customer_name, plate FROM orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
        [id, user.tenantId]
      );
      if (orderCheck.rows.length === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Sipariş bulunamadı." }, { status: 404 });
      }
      if (orderCheck.rows[0].status !== "BEKLEMEDE") {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Bu sipariş zaten kapatılmış." }, { status: 409 });
      }
      // Girilen ödemelerin toplamı sipariş tutarını aşamaz (yanlışlıkla fazla
      // girilen bir ödeme tutarı sessizce kabul edilip paid_amount'u şişirmesin).
      if (totalPaid > Number(orderCheck.rows[0].total_amount) + 0.01) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "Girilen ödeme toplamı sipariş tutarını aşamaz." },
          { status: 400 }
        );
      }

      for (const p of resolvedPayments) {
        await client.query(
          "INSERT INTO order_payments (tenant_id, order_id, payment_type, amount, kasa_id) VALUES ($1, $2, $3, $4, $5)",
          [user.tenantId, id, p.payment_type, p.amount, p.kasa_id]
        );
      }

      // payment_note undefined (istemci hiç göndermediyse) ile null (kullanıcı
      // notu BİLEREK boşalttı) birbirinden ayrılmalı — COALESCE ikisini de SQL
      // NULL'a çevirip ayırt edemezdi, o yüzden CASE + ayrı bir "gönderildi mi"
      // bayrağı kullanılıyor.
      await client.query(
        `UPDATE orders
         SET status = 'TAMAMLANDI', payment_type = $1, payment_date = NOW(), paid_amount = $3,
             payment_note = CASE WHEN $5 THEN $6 ELSE payment_note END
         WHERE id = $2 AND tenant_id = $4`,
        [summaryType, id, totalPaid, user.tenantId, paymentNote !== undefined, paymentNote ?? null]
      );

      // Girilen kırılımda "Cari" tutar varsa müşterinin cari bakiyesine borç
      // olarak yansır — bkz. src/lib/customerLedger.ts.
      await syncOrderLedger(client, user.tenantId!, Number(id), orderCheck.rows[0].customer_name, user.userId);

      await client.query("COMMIT");
      await logAudit({
        tenantId: user.tenantId!, userId: user.userId, username: user.username,
        action: "order.payment", tableName: "orders", recordId: Number(id),
        detail: `Plaka: ${orderCheck.rows[0].plate || "—"}, Ödeme: ${summaryType}, Tutar: ${totalPaid}`,
      });
    } catch (err) {
      await client.query("ROLLBACK");
      if (err instanceof LedgerCustomerRequiredError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      throw err;
    } finally {
      client.release();
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

// Sipariş bilgilerini ve işlem satırlarını düzenler — ödeme kapatma (PATCH) ile
// karıştırılmasın diye ayrı bir uç. Mevcut satırlar id ile eşleştirilip güncellenir
// (payment_type'ları korunur), gönderilmeyen id'ler silinir, id'siz satırlar eklenir.
// `payments` gönderilirse (sipariş daha önce kapatılıp parçalı ödeme girilmişse),
// order_payments da baştan yazılır — yanlış girilen ödeme tipi/tutarını düzeltmenin
// tek yolu budur (PATCH yalnızca ilk kapatmada, BEKLEMEDE iken çalışır).
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "orders.edit")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const body = await readJson(request);
    if (!body) return invalidBody();
    const { plate, customer_name, customer_phone, notes, lines, payments, custom_order_no, payment_note } = body;
    // "Aracı Getiren" yalnızca gönderildiyse güncellenir (eski istemci
    // göndermezse mevcut değer kalır).
    const driverProvided = "driver_name" in body || "driver_phone" in body;
    const driverName = String(body.driver_name ?? "").trim().slice(0, 100) || null;
    const driverPhone = String(body.driver_phone ?? "").trim().slice(0, 20) || null;

    if (!Array.isArray(lines) || lines.length === 0) {
      return NextResponse.json({ error: "En az bir satır zorunludur." }, { status: 400 });
    }
    // Bu handler'ın ihtiyaç duyduğu TÜM ayarlar (plate_required,
    // custom_order_no_enabled, auto_register_customers, payment_types) aynı
    // app_settings satırından — 4 ayrı sorgu yerine tek getAppSettings()
    // çağrısı (bkz. src/lib/settings.ts getOrderCreationSettings ile aynı
    // gerekçe, POST /api/orders'taki karşılığı).
    const { plate_required: plateRequired, custom_order_no_enabled: customOrderNoEnabled, auto_register_customers: autoRegisterCustomers, payment_types } =
      await getAppSettings(user.tenantId!);

    // Plaka, Genel Ayarlar'dan kapatılmadıkça zorunlu kalır (bkz. POST
    // /api/orders'taki aynı kontrol, #955 vakası).
    const plateValue: string | null = String(plate ?? "").replace(/\s+/g, "").toUpperCase().slice(0, 20) || null;
    const customerNameTrimmed = String(customer_name ?? "").trim();
    if (plateRequired && !plateValue) {
      return NextResponse.json({ error: "Plaka zorunludur." }, { status: 400 });
    }
    if (!plateRequired && !plateValue && !customerNameTrimmed) {
      return NextResponse.json({ error: "Plaka veya müşteri adından en az biri girilmelidir." }, { status: 400 });
    }

    // Sipariş gerçekten bu firmaya mı ait — bu kontrol olmadan da
    // order_services'teki composite FK (tenant_id, order_id) yanlış firmaya
    // yazmayı engeller, ama o zaman düzgün bir 404 yerine 500 dönerdi.
    const ownershipCheck = await pool.query<{ id: number; custom_order_no: string | null; payment_note: string | null }>(
      "SELECT id, custom_order_no, payment_note FROM orders WHERE id = $1 AND tenant_id = $2",
      [id, user.tenantId]
    );
    if (ownershipCheck.rowCount === 0) {
      return NextResponse.json({ error: "Sipariş bulunamadı." }, { status: 404 });
    }

    // Manuel Sipariş No — bkz. POST /api/orders'taki aynı gerekçe/desen, artı
    // bir farkla: ayar SONRADAN kapatılmış olsa bile, bu sipariş zaten bir
    // numaraya sahipse istemci (Düzelt ekranı) o alanı hâlâ gösterir/gönderir
    // — kullanıcı isterse düzeltebilir, isterse bilerek boşaltıp #id'ye
    // döndürebilir. Alan hiç gönderilmediyse (custom_order_no === undefined,
    // yani bu siparişte hiç numara yoktu VE ayar da kapalıydı) mevcut değere
    // (zaten null) dokunulmaz.
    let customOrderNo: string | null;
    if (customOrderNoEnabled) {
      customOrderNo = String(custom_order_no ?? "").trim().slice(0, 50);
      if (!customOrderNo) {
        return NextResponse.json({ error: "Sipariş numarası zorunludur." }, { status: 400 });
      }
    } else if (custom_order_no !== undefined) {
      customOrderNo = String(custom_order_no ?? "").trim().slice(0, 50) || null;
    } else {
      customOrderNo = ownershipCheck.rows[0].custom_order_no;
    }

    // Ödeme Notu — custom_order_no ile aynı desen: alan gönderildiyse (boş da
    // olsa, kullanıcı bilerek temizlemiş olabilir) yeni değer yazılır, hiç
    // gönderilmediyse mevcut değere dokunulmaz. Ayar/izin gerektirmez, her
    // zaman düzenlenebilir (kapatırken veya sonradan).
    const paymentNote: string | null = payment_note !== undefined
      ? (String(payment_note ?? "").trim().slice(0, 500) || null)
      : ownershipCheck.rows[0].payment_note;

    // Genel Ayarlar'dan sonradan kaldırılmış bir ödeme tipi, o değeri zaten
    // taşıyan eski bir siparişin düzenlenmesini (alakasız bir alan değişse
    // bile) engellemesin diye bu siparişte hâlâ kayıtlı olan değerler de bu
    // istek özelinde ayrıca kabul edilir — ayarlar listesine geri eklenmez,
    // sadece bu siparişin kendi geçmiş verisiyle çakışmayı önler.
    const existingPaymentTypes = await pool.query<{ payment_type: string }>(
      `SELECT payment_type FROM order_services WHERE order_id = $1 AND tenant_id = $2 AND payment_type IS NOT NULL
       UNION
       SELECT payment_type FROM order_payments WHERE order_id = $1 AND tenant_id = $2`,
      [id, user.tenantId]
    );
    const orderPaymentOptions = Array.from(new Set([
      ...flatPaymentOptions(payment_types),
      ...existingPaymentTypes.rows.map((r) => r.payment_type),
    ]));
    // Satırlar VE aşağıdaki parçalı ödemeler genelde aynı tipi (+ Nakit'te
    // aynı kasa_id'yi) paylaşır — tek istek içinde aynı (tip, kasa_id) çifti
    // bir daha sorgulanmasın diye TEK bir resolver ikisi arasında paylaşılır
    // (bkz. src/lib/kasalar.ts: createKasaResolver).
    const resolveKasa = createKasaResolver(pool, user.tenantId!);
    for (const l of lines as EditLineInput[]) {
      if (!l.service_name || !String(l.service_name).trim()) {
        return NextResponse.json({ error: "Her satır için işlem adı zorunludur." }, { status: 400 });
      }
      // Boş/null geçerlidir (henüz ödeme tipi girilmemiş satır) — ama doluysa
      // PATCH ile aynı kurala uymalı (ör. tek başına "Mail Order" geçersiz).
      if (l.payment_type && !isValidPaymentType(l.payment_type, orderPaymentOptions)) {
        return NextResponse.json({ error: "Geçersiz ödeme tipi." }, { status: 400 });
      }
      try {
        l.kasa_id = await resolveKasa(l.payment_type, l.kasa_id);
      } catch (err) {
        if (err instanceof InvalidKasaError) return NextResponse.json({ error: err.message }, { status: 400 });
        throw err;
      }
    }

    const totalAmount = (lines as EditLineInput[]).reduce((sum, l) => sum + Number(l.unit_price || 0), 0);
    if (totalAmount <= 0) {
      return NextResponse.json({ error: "Sipariş tutarı 0'dan büyük olmalıdır." }, { status: 400 });
    }

    // Parçalı ödeme (order_payments) düzeltmesi: yalnızca sipariş daha önce
    // "Ödeme Al & Kapat" ile kapatılmışsa (Düzelt ekranı bu bölümü o zaman
    // gösterir) gönderilir — undefined ise hiç dokunulmaz (PATCH akışı korunur).
    // Boş dizi ([]) ise, kullanıcı bir satıra tek bir ödeme tipi seçerek parçalı
    // ödemeyi bilinçli olarak sıfırlamış demektir — mevcut order_payments kayıtları
    // silinir, özet satır bazlı payment_type'lardan yeniden hesaplanır.
    let editedPayments: { payment_type: string; amount: number; kasa_id: number | null }[] | null = null;
    let clearPayments = false;
    if (payments !== undefined) {
      if (!Array.isArray(payments)) {
        return NextResponse.json({ error: "Geçersiz ödeme verisi." }, { status: 400 });
      }
      if (payments.length === 0) {
        clearPayments = true;
      } else {
        editedPayments = [];
        for (const p of payments as { payment_type: string; amount: number; kasa_id?: number | null }[]) {
          if (!p.payment_type || !isValidPaymentType(p.payment_type, orderPaymentOptions)) {
            return NextResponse.json({ error: "Geçersiz ödeme tipi." }, { status: 400 });
          }
          const amt = Number(p.amount);
          if (!Number.isFinite(amt) || amt <= 0) {
            return NextResponse.json({ error: "Geçersiz tutar." }, { status: 400 });
          }
          let kasaId: number | null;
          try {
            kasaId = await resolveKasa(p.payment_type, p.kasa_id);
          } catch (err) {
            if (err instanceof InvalidKasaError) return NextResponse.json({ error: err.message }, { status: 400 });
            throw err;
          }
          editedPayments.push({ payment_type: p.payment_type, amount: amt, kasa_id: kasaId });
        }
        const totalPaid = editedPayments.reduce((sum, p) => sum + p.amount, 0);
        if (totalPaid > totalAmount + 0.01) {
          return NextResponse.json(
            { error: "Girilen ödeme toplamı sipariş tutarını aşamaz." },
            { status: 400 }
          );
        }
      }
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const serviceIdByName = await resolveServiceIds(client, user.tenantId!, lines as EditLineInput[]);
      await upsertDirectoryNames(client, "suppliers", user.tenantId!, (lines as EditLineInput[]).map((l) => l.supplier));
      if (autoRegisterCustomers && customer_name && String(customer_name).trim()) {
        await client.query(
          `INSERT INTO customers (tenant_id, name, phone) VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, name) DO UPDATE SET phone = COALESCE(customers.phone, EXCLUDED.phone)`,
          [user.tenantId, String(customer_name).trim(), customer_phone || null]
        );
      }

      // paid_amount, kapatma sırasında total_amount'tan ayrı sabitlenir (indirim
      // olabilir diye). Satırlar düzenlenip toplam değiştiğinde, gerçek bir indirim
      // yoksa (paid_amount eski total_amount'a eşitse) paid_amount da yeni toplamla
      // senkron tutulur — aksi hâlde raporlar silinen/değişen satırlardan önceki
      // eski tutarı göstermeye devam ederdi. Gerçek bir indirim varsa dokunulmaz.
      const oldResult = await client.query<{ total_amount: string | null; paid_amount: string | null }>(
        "SELECT total_amount, paid_amount FROM orders WHERE id = $1 AND tenant_id = $2",
        [id, user.tenantId]
      );
      const oldTotal = oldResult.rows[0]?.total_amount != null ? Number(oldResult.rows[0].total_amount) : null;
      const oldPaid = oldResult.rows[0]?.paid_amount != null ? Number(oldResult.rows[0].paid_amount) : null;
      // Sipariş hiç kapatılmadıysa (paid_amount hâlâ NULL) elle dokunulmaz —
      // ödeme "Ödeme Al & Kapat" akışında set edilir, düzenlemeyle erken atanmaz.
      // Parçalı ödeme girişleri de bu ekrandan düzeltildiyse (editedPayments),
      // yeni toplamları paid_amount'u belirler — eski indirim mantığı devre dışı kalır.
      // Parçalı ödeme sıfırlanıp satır bazlı ödeme tiplerine geçildiyse
      // (clearPayments) her satır kendi tipiyle TAM tahsil edilmiş sayılır
      // (cari borcu da satırın tam tutarından yazılır, bkz. customerLedger.ts)
      // — eski parçalı girişten kalan "indirim" taşınmaz; aksi hâlde Yıllık
      // Özet'teki ciro, satır tipleri ve cari ile çelişirdi (Ustalas #1771).
      const editedPaymentsTotal = editedPayments?.reduce((sum, p) => sum + p.amount, 0) ?? null;
      const newPaidAmount = editedPaymentsTotal != null
        ? editedPaymentsTotal
        : (oldPaid == null ? null : (clearPayments || oldPaid === oldTotal ? totalAmount : oldPaid));

      // Resmi faturası olan siparişte tutar/satır değişmez (plaka, not vb. serbest).
      const invoice = await getActiveInvoiceForOrder(client, user.tenantId!, id);
      if (invoice) {
        const current = await client.query<{ id: number; service_id: number; quantity: number; unit_price: string }>(
          "SELECT id, service_id, quantity, unit_price FROM order_services WHERE order_id = $1 AND tenant_id = $2",
          [id, user.tenantId]
        );
        const incoming = (lines as EditLineInput[]).map((l) => ({
          id: l.id ?? null,
          serviceId: serviceIdByName.get(String(l.service_name).trim()) ?? -1,
          quantity: Math.max(1, Math.round(Number(l.quantity) || 1)),
          unitPrice: Number(l.unit_price) || 0,
        }));
        const linesChanged = invoicedLinesChanged(
          current.rows.map((r) => ({ id: r.id, serviceId: r.service_id, quantity: r.quantity, unitPrice: Number(r.unit_price) })),
          incoming
        );
        const cents = (n: number | null) => (n == null ? null : Math.round(n * 100));
        if (linesChanged || cents(totalAmount) !== cents(oldTotal) || cents(newPaidAmount) !== cents(oldPaid)) {
          await client.query("ROLLBACK");
          return NextResponse.json({ error: orderLockedMessage(invoice) }, { status: 409 });
        }
      }

      // customOrderNo yukarıda zaten doğru şekilde çözüldü (ayar açıksa yeni
      // doğrulanmış değer; kapalıyken alan gönderildiyse kullanıcının
      // düzenlediği/bilerek boşalttığı değer; hiç gönderilmediyse mevcut
      // değer) — burada doğrudan yazılır, ayrıca bir CASE'e gerek yok.
      // Plaka düzeltilince araç bağlantısı da yeni plakaya göre yeniden kurulur
      // (biçime uymuyorsa bağlantı kalkar).
      const vehicleId = await linkVehicle(client, user.tenantId!, plateValue);
      await client.query(
        `UPDATE orders SET plate = $1, customer_name = $2, customer_phone = $3, notes = $4,
                            total_amount = $5, paid_amount = $6, custom_order_no = $9, payment_note = $10, vehicle_id = $11,
                            driver_name = CASE WHEN $12 THEN $13 ELSE driver_name END,
                            driver_phone = CASE WHEN $12 THEN $14 ELSE driver_phone END
         WHERE id = $7 AND tenant_id = $8`,
        [plateValue, customer_name || null, customer_phone || null, notes || null, totalAmount, newPaidAmount, id, user.tenantId, customOrderNo, paymentNote, vehicleId, driverProvided, driverName, driverPhone]
      );

      const existingResult = await client.query<{ id: number; product_id: number | null; quantity: number }>(
        "SELECT id, product_id, quantity FROM order_services WHERE order_id = $1 AND tenant_id = $2",
        [id, user.tenantId]
      );
      const existingIds = new Set(existingResult.rows.map((r) => r.id));
      const existingById = new Map(existingResult.rows.map((r) => [r.id, r]));
      const keptIds = new Set((lines as EditLineInput[]).filter((l) => l.id != null).map((l) => l.id));
      const toDelete = Array.from(existingIds).filter((eid) => !keptIds.has(eid));

      // Kaldırılan satırlar bir partiye bağlıysa, düştükleri stok geri eklenir.
      for (const eid of toDelete) {
        const old = existingById.get(eid);
        if (old?.product_id) await restoreStock(client, user.tenantId!, old.product_id, old.quantity);
      }
      if (toDelete.length > 0) {
        await client.query("DELETE FROM order_services WHERE id = ANY($1) AND tenant_id = $2", [toDelete, user.tenantId]);
      }

      for (const l of lines as EditLineInput[]) {
        const serviceId = serviceIdByName.get(String(l.service_name).trim());
        if (!serviceId) continue;
        const quantity = Math.max(1, Math.round(Number(l.quantity) || 1));
        const unitPrice = Number(l.unit_price) || 0;
        const costPrice = l.cost_price != null ? Number(l.cost_price) : null;
        const productId = l.product_id || null;

        if (l.id != null && existingIds.has(l.id)) {
          // Stok mutabakatı: eski ve yeni parti farklıysa eski parti geri
          // eklenir, yeni partiden düşülür; aynı partiyse sadece miktar farkı
          // (delta) uygulanır — böylece aynı parti gereksiz yere geri/ileri oynatılmaz.
          const old = existingById.get(l.id);
          const oldProductId = old?.product_id ?? null;
          const oldQuantity = old?.quantity ?? 0;
          if (oldProductId !== productId) {
            if (oldProductId) await restoreStock(client, user.tenantId!, oldProductId, oldQuantity);
            if (productId) await deductStock(client, user.tenantId!, productId, quantity);
          } else if (productId) {
            const delta = quantity - oldQuantity;
            if (delta > 0) await deductStock(client, user.tenantId!, productId, delta);
            else if (delta < 0) await restoreStock(client, user.tenantId!, productId, -delta);
          }

          await client.query(
            `UPDATE order_services
             SET service_id = $1, unit_price = $2, quantity = $3, cost_price = $4,
                 supplier = $5, stock_code = $6, size_desc = $7, brand = $8, model_name = $9,
                 payment_type = $10, product_id = $11, kasa_id = $12
             WHERE id = $13 AND order_id = $14 AND tenant_id = $15`,
            [serviceId, unitPrice, quantity, costPrice, l.supplier || null, l.stock_code || null, l.size_desc || null, l.brand || null, l.model_name || null, l.payment_type || null, productId, l.kasa_id ?? null, l.id, id, user.tenantId]
          );
        } else {
          if (productId) await deductStock(client, user.tenantId!, productId, quantity);
          await client.query(
            `INSERT INTO order_services
               (tenant_id, order_id, service_id, unit_price, quantity, cost_price, supplier, stock_code, size_desc, brand, model_name, payment_type, product_id, kasa_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [user.tenantId, id, serviceId, unitPrice, quantity, costPrice, l.supplier || null, l.stock_code || null, l.size_desc || null, l.brand || null, l.model_name || null, l.payment_type || null, productId, l.kasa_id ?? null]
          );
        }
      }

      if (editedPayments) {
        // Parçalı ödeme girişleri baştan yazılır — mevcut kayıtlar silinip
        // düzenlenmiş liste eklenir (PATCH'teki ilk girişle aynı mantık).
        await client.query("DELETE FROM order_payments WHERE order_id = $1 AND tenant_id = $2", [id, user.tenantId]);
        for (const p of editedPayments) {
          await client.query(
            "INSERT INTO order_payments (tenant_id, order_id, payment_type, amount, kasa_id) VALUES ($1, $2, $3, $4, $5)",
            [user.tenantId, id, p.payment_type, p.amount, p.kasa_id]
          );
        }
        const distinct = Array.from(new Set(editedPayments.map((p) => p.payment_type)));
        const summaryType = distinct.length === 1 ? distinct[0] : "Karışık";
        await client.query("UPDATE orders SET payment_type = $1 WHERE id = $2 AND tenant_id = $3", [summaryType, id, user.tenantId]);
      } else {
        // clearPayments: kullanıcı bir satıra tek bir ödeme tipi seçip parçalı
        // ödemeyi bilinçli sıfırladı — eski order_payments kayıtları artık satır
        // bazlı özetle çelişir, bu yüzden silinir (aksi hâlde raporlar hâlâ eski
        // parçalı dağılımı gösterirdi).
        if (clearPayments) {
          await client.query("DELETE FROM order_payments WHERE order_id = $1 AND tenant_id = $2", [id, user.tenantId]);
        }
        // Sipariş seviyesindeki payment_type özet değeridir (bkz. PATCH) — satır
        // ödeme tipleri düzenlemede değişmiş olabileceğinden burada da güncellenir.
        const finalTypes = (lines as EditLineInput[]).map((l) => l.payment_type).filter((p): p is string => !!p);
        const distinct = Array.from(new Set(finalTypes));
        const summaryType = distinct.length === 0 ? null : distinct.length === 1 ? distinct[0] : "Karışık";
        if (finalTypes.length > 0 || clearPayments) {
          await client.query("UPDATE orders SET payment_type = $1 WHERE id = $2 AND tenant_id = $3", [summaryType, id, user.tenantId]);
        }
      }

      // Girilen kırılımda "Cari" tutar varsa müşterinin cari bakiyesine borç
      // olarak yansır — bkz. src/lib/customerLedger.ts. editedPayments'tan mı
      // yoksa satır bazlı payment_type'lardan mı geldiğine bakılmaksızın,
      // her iki durumda da order_services/order_payments artık güncel
      // olduğundan senkron tek bir yerden (COMMIT'ten hemen önce) yapılır.
      await syncOrderLedger(client, user.tenantId!, Number(id), customer_name, user.userId);

      await client.query("COMMIT");
      await logAudit({
        tenantId: user.tenantId!, userId: user.userId, username: user.username,
        action: "order.update", tableName: "orders", recordId: Number(id),
        detail: `Plaka: ${plate}${customer_name ? `, Müşteri: ${customer_name}` : ""}`,
      });
    } catch (err) {
      await client.query("ROLLBACK");
      if (err instanceof InsufficientStockError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      if (err instanceof LedgerCustomerRequiredError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      if (err && typeof err === "object" && "code" in err && err.code === "23505") {
        return NextResponse.json({ error: "Bu sipariş numarası zaten kullanılıyor." }, { status: 409 });
      }
      throw err;
    } finally {
      client.release();
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
