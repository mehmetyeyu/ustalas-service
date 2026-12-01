// Borç/ödeme defterlerinin ortak FIFO özeti: çalışan defteri (src/lib/employees.ts)
// ve tedarikçi carisi (src/lib/purchases.ts) aynı kuralı kullanır — müşteri
// cari defterindeki gibi ödeme en eski borçtan başlayarak düşer; borçtan önce
// gelen ödeme avans olarak bekler ve sonraki borca düşer. Vadesi bugünden
// önce olan kalan "gecikmiş".
//
// direction +1 = borç (biz borçlanırız: maaş, prim, alış faturası, borç
// açılışı), −1 = ödeme/alacak (ödeme, avans açılışı).

export interface FifoRow {
  id: number;
  direction: 1 | -1;
  amount: number;
  entry_date: string; // YYYY-MM-DD
  due_date: string | null;
  // Ödeme belirli bir borca bağlıysa (ör. faturayla birlikte "şimdi ödendi"),
  // önce o borç kapanır, kalan en eskiden düşer.
  target_id?: number | null;
}

export type FifoOpenItem<T extends FifoRow> = T & { remaining: number; overdue: boolean };

export interface FifoSummary<T extends FifoRow> {
  balance: number; // + ödenecek (biz borçluyuz), − avans
  overdue: number; // vadesi geçmiş kalan
  payable: number; // vadesi gelmemiş / bugün kalan
  advance: number; // fazla ödenen (avans)
  openItems: FifoOpenItem<T>[];
}

const EPS = 0.005;
const round2 = (n: number) => Math.round(n * 100) / 100;

// rows kronolojik (entry_date, id) gelmeli.
export function summarizeFifo<T extends FifoRow>(rows: T[], today: string): FifoSummary<T> {
  const queue: FifoOpenItem<T>[] = [];
  let pool = 0;
  let balance = 0;
  for (const row of rows) {
    if (row.direction === 1) {
      balance += row.amount;
      const applied = Math.min(pool, row.amount);
      pool -= applied;
      const remaining = row.amount - applied;
      if (remaining > EPS) queue.push({ ...row, remaining, overdue: false });
      continue;
    }
    balance -= row.amount;
    let credit = row.amount;
    const ti = row.target_id != null ? queue.findIndex((q) => q.id === row.target_id) : -1;
    if (ti >= 0) {
      const applied = Math.min(queue[ti].remaining, credit);
      queue[ti].remaining -= applied;
      credit -= applied;
      if (queue[ti].remaining <= EPS) queue.splice(ti, 1);
    }
    while (credit > EPS && queue.length > 0) {
      const applied = Math.min(queue[0].remaining, credit);
      queue[0].remaining -= applied;
      credit -= applied;
      if (queue[0].remaining <= EPS) queue.shift();
    }
    if (credit > EPS) pool += credit;
  }
  let overdue = 0;
  let payable = 0;
  const openItems = queue.map((q) => {
    const remaining = round2(q.remaining);
    const isOverdue = !!q.due_date && q.due_date < today;
    if (isOverdue) overdue += remaining; else payable += remaining;
    return { ...q, remaining, overdue: isOverdue };
  });
  return { balance: round2(balance), overdue: round2(overdue), payable: round2(payable), advance: round2(pool), openItems };
}

// Liste satırındaki durum.
export type BalanceStatus = "overdue" | "payable" | "advance" | "none";
export function balanceStatus(s: { balance: number; overdue: number }): BalanceStatus {
  if (s.balance > EPS) return s.overdue > EPS ? "overdue" : "payable";
  if (s.balance < -EPS) return "advance";
  return "none";
}
