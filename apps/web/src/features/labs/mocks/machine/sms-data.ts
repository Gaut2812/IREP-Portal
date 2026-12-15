/**
 * The mock lab's SMS spam dataset (plan §2.1 and §6): generated, deterministic, with the columns of the public
 * sms-spam set. English and Tanglish (Tamil in Latin letters) messages, as students in Tamil Nadu receive them.
 *
 * - `train.csv` (label,text): 500 rows, 20 of them exact duplicates of earlier rows (task 1 drops them).
 * - `test.csv` (id,text): 100 rows. Their labels are only in `smsTestLabels()`, which only the checker imports:
 *   the lab machine never has them (§5.4).
 */

type Label = "ham" | "spam";

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

/** mulberry32: a small seeded random generator, so every mock run has the same rows. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FILL: Record<string, (r: () => number) => string> = {
  amt: (r) => pick(r, ["5000", "10000", "25000", "50000", "1 lakh", "2 lakh"]),
  phone: (r) => `9${Math.floor(r() * 9000 + 1000)}0 ${Math.floor(r() * 90000 + 10000)}`,
  link: (r) => pick(r, ["bit.ly/kyc-upd", "tinyurl.com/free-gift", "bit.ly/claim-now", "rb.gy/offer24", "is.gd/win-prize"]),
  prize: (r) => pick(r, ["iPhone", "laptop", "scooter", "gold coin", "smart TV"]),
  bank: (r) => pick(r, ["SBI", "HDFC", "Indian Bank", "ICICI", "Canara"]),
  n: (r) => String(pick(r, [2, 3, 5, 10, 15, 20])),
  place: (r) => pick(r, ["library", "canteen", "bus stop", "main gate", "lab", "hostel", "auditorium", "seminar hall", "parking", "temple"]),
  time: (r) => pick(r, ["9", "9:30", "10", "10:30", "11", "2", "3:45", "4", "5", "6:15"]),
  subject: (r) => pick(r, ["DBMS", "OS", "maths", "physics", "Java", "networks"]),
  room: (r) => String(Math.floor(r() * 300 + 100)),
  day: (r) => pick(r, ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]),
  name: (r) => pick(r, ["Karthik", "Divya", "Arun", "Meena", "Ravi", "Priya"]),
  otp: (r) => String(Math.floor(r() * 900000 + 100000)),
};

const TEMPLATES: Record<Label, string[]> = {
  spam: [
    "WINNER! You have won Rs {amt}. Call {phone} now to claim",
    "Your KYC is pending. Update now at {link} or your account will be blocked",
    "Get {n}GB free data daily! Reply YES to activate",
    "Congratulations! You are selected for a free {prize}. Click {link}",
    "URGENT: Your {bank} account is suspended. Verify now at {link}",
    "You have a pending reward of Rs {amt}. Claim before midnight at {link}",
    "Earn Rs {amt} per week working from home. WhatsApp {phone}",
    "Loan approved for Rs {amt} at 0% interest. Apply now {link}",
    "Ungalukku Rs {amt} prize vizhundhirukku! Udane {phone} ku call pannunga",
    "Free recharge offer! Indha link click pannunga {link}",
    "Ungal {bank} account block aagum. Ippove KYC update pannunga {link}",
    "Veetla irundhe Rs {amt} sambadhikkalam. {phone} ku WhatsApp pannunga",
    "Dear student, your exam fee refund of Rs {amt} is ready. Update bank details at {link}",
    "Placement offer from a top MNC! Pay Rs {amt} registration fee to confirm. Call {phone}",
    "Hi {name}, your parcel is on hold. Pay Rs 25 delivery fee at {link}",
  ],
  ham: [
    "Are we meeting at the {place} at {time}?",
    "Can you send me the {subject} notes?",
    "Class is shifted to room {room} today",
    "Your OTP for login is {otp}. Do not share it",
    "Mom said dinner is ready",
    "Bus is late. Reaching in {n} min",
    "{subject} assignment is due on {day}",
    "Happy birthday {name}! Have a great day",
    "Lab exam starts at {time}. Bring your record",
    "Naan {place} la irukken. Nee enga?",
    "{subject} notes anuppu da",
    "Inniku class {time} ku start aagum",
    "Amma saapida koopdranga. Seekiram vaa",
    "Bus late aagudhu. {n} nimishathula varen",
    "{name} kitta {subject} book irukka?",
    "Placement drive on {day}. Register at the placement office",
    "Exam fee last date is {day}. Pay at the college office",
    "{name}, did you get the offer letter mail?",
    "Free {subject} workshop on {day} in room {room}",
    "Call me when you are free. {name}",
  ],
};

const fill = (r: () => number, t: string) => t.replace(/\{(\w+)\}/g, (_, k: string) => FILL[k](r));

/** One quoted CSV field when it needs quotes (the generator writes no commas, but stay correct). */
const csv = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** `count` different messages, about 25% spam (a repeat is drawn again with the same label, so the share holds). */
function messages(seed: number, count: number, avoid: Set<string> = new Set()): { label: Label; text: string }[] {
  const r = rng(seed);
  const out: { label: Label; text: string }[] = [];
  const seen = new Set(avoid);
  while (out.length < count) {
    const label: Label = r() < 0.25 ? "spam" : "ham";
    let text = fill(r, pick(r, TEMPLATES[label]));
    while (seen.has(text)) text = fill(r, pick(r, TEMPLATES[label]));
    seen.add(text);
    out.push({ label, text });
  }
  return out;
}

export const SMS_TRAIN_UNIQUE = 480;
export const SMS_TRAIN_DUPLICATES = 20;

const TRAIN = (() => {
  const rows = messages(2027, SMS_TRAIN_UNIQUE);
  const r = rng(7);
  // 20 exact copies of earlier rows, placed right after them (forwarded messages arrive twice)
  const dupes = new Set<number>();
  while (dupes.size < SMS_TRAIN_DUPLICATES) dupes.add(Math.floor(r() * SMS_TRAIN_UNIQUE));
  return rows.flatMap((row, i) => (dupes.has(i) ? [row, row] : [row]));
})();

const TEST = messages(4049, 100, new Set(TRAIN.map((x) => x.text))).map((x, i) => ({ id: i + 1, ...x }));

export const SMS_TRAIN = `label,text\n${TRAIN.map((x) => `${x.label},${csv(x.text)}`).join("\n")}\n`;
export const SMS_TEST = `id,text\n${TEST.map((x) => `${x.id},${csv(x.text)}`).join("\n")}\n`;

/** The hidden labels of `test.csv`, by id. Only the checker reads them. */
export function smsTestLabels(): Map<string, Label> {
  return new Map(TEST.map((x) => [String(x.id), x.label]));
}
