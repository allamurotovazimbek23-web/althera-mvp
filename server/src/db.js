'use strict';

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.SQLITE_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'althera.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const MIGRATIONS = [
  {
    version: 1,
    name: 'initial-schema',
    sql: `
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id INTEGER UNIQUE,
  username TEXT,
  display_name TEXT NOT NULL,
  email TEXT UNIQUE,
  password_hash TEXT,
  auth_provider TEXT NOT NULL DEFAULT 'guest' CHECK (auth_provider IN ('telegram','password','guest')),
  locale TEXT NOT NULL DEFAULT 'uz' CHECK (locale IN ('uz','en','ru')),
  tz_offset_min INTEGER NOT NULL DEFAULT 300,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  xp INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  streak_current INTEGER NOT NULL DEFAULT 0,
  streak_best INTEGER NOT NULL DEFAULT 0,
  last_activity_day TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE modules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  title_json TEXT NOT NULL,
  description_json TEXT NOT NULL
);
CREATE TABLE lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  sort INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL DEFAULT 50,
  content_json TEXT NOT NULL
);
CREATE TABLE user_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed')),
  quiz_score REAL NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  UNIQUE (user_id, lesson_id)
);
CREATE TABLE badges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  title_json TEXT NOT NULL,
  description_json TEXT NOT NULL,
  rule_json TEXT NOT NULL
);
CREATE TABLE user_badges (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_id INTEGER NOT NULL REFERENCES badges(id) ON DELETE CASCADE,
  awarded_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, badge_id)
);
CREATE TABLE transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('xp','payment')),
  direction TEXT NOT NULL CHECK (direction IN ('credit','debit')),
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UZS',
  description TEXT NOT NULL DEFAULT '',
  ref_type TEXT,
  ref_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UZS',
  status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created','prepared','confirmed','failed','cancelled')),
  click_trans_id TEXT,
  click_paydoc_id TEXT,
  merchant_prepare_id INTEGER,
  merchant_confirm_id INTEGER,
  error_code INTEGER,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_payments_click_trans ON payments(click_trans_id) WHERE click_trans_id IS NOT NULL;
CREATE TABLE mentor_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  ip TEXT,
  meta_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_audit_user ON audit_log(user_id, created_at);
CREATE INDEX idx_progress_user ON user_progress(user_id);
CREATE INDEX idx_transactions_user ON transactions(user_id, created_at);
CREATE INDEX idx_mentor_user ON mentor_messages(user_id, created_at);
`,
  },
];

function migrate() {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    const run = db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(m.version, m.name);
    });
    run();
    console.log(`[althera] applied migration ${m.version}: ${m.name}`);
  }
}

const auditStmt = () => db.prepare(
  'INSERT INTO audit_log (user_id, action, entity, entity_id, ip, meta_json) VALUES (?, ?, ?, ?, ?, ?)'
);
function audit(userId, action, entity, entityId, ip, meta) {
  auditStmt().run(userId || null, action, entity, entityId == null ? null : String(entityId), ip || null,
    meta == null ? null : JSON.stringify(meta));
}

/* ------------------------------------------------------------------ */
/* Seed: 3 modules x 3 lessons (Uzbek + English), XP values, 5 badges  */
/* ------------------------------------------------------------------ */

const SEED_MODULES = [
  {
    code: 'financial-literacy',
    sort: 1,
    title: { uz: 'Moliyaviy savodxonlik', en: 'Financial Literacy' },
    description: {
      uz: 'Pullingizni hisoblash, tejash va xavfsiz qarz olish asoslari.',
      en: 'Master the basics of tracking money, saving and borrowing safely.',
    },
    lessons: [
      {
        xp: 50,
        content: {
          title: { uz: 'Pul va byudjet: birinchi qadam', en: 'Money & budget: the first step' },
          sections: [
            { h: { uz: 'Byudjet nima?', en: 'What is a budget?' }, body: {
              uz: 'Byudjet — bu bir oy ichida qo‘lga kiradigan va ketadigan pullaringizning rejasi. Daromadingizni yozib borish xarajotlaringizni nazorat qilishning eng oson usuli. Telefon eslatmasi yoki daftar yetarli — asosiysi, har kuni 2 daqiqa vaqt ajratish.',
              en: 'A budget is a plan for the money that comes in and goes out each month. Writing your income down is the simplest way to keep spending under control. A phone note or a notebook is enough — the key is 2 minutes every day.',
            } },
            { h: { uz: '50/30/20 qoidasi', en: 'The 50/30/20 rule' }, body: {
              uz: 'Oddiy boshlanish uchun: daromadning 50% ehtiyojlarga (ovqat, ijara, transport), 30% xohishlarga (ko‘ngilxushlik), 20% tejash va investitsiyaga. Markaziy Osiyo sharoitida ko‘pchilik oila uchun ham tejashi kerak — bu holda 30% va 20% ni almashtiring: xohishlarni 20% ga qisqartiring.',
              en: 'A simple start: 50% of income for needs (food, rent, transport), 30% for wants, 20% for saving and investing. In Central Asia many people also support family — then swap the numbers: cut wants to 20% and keep 30% for savings and family support.',
            } },
            { h: { uz: 'Kichik amaliyot', en: 'A tiny exercise' }, body: {
              uz: 'Bu oyda daromadingiz va oxirgi 3 oylik o‘rtacha xarajotingizni yozing. Agar xarajot daromaddan katta bo‘lsa — farqni toping va haftalik 1 ta kichik xarajotni olib tashlashga harakat qiling.',
              en: 'Write down this month\u2019s income and your average spending of the last 3 months. If spending is higher than income, find the gap and try to remove one small weekly expense.',
            } },
          ],
          quiz: [
            { q: { uz: '50/30/20 qoidasida 20% nima uchun?', en: 'What is the 20% in the 50/30/20 rule for?' },
              options: { uz: ['Ehtiyojlar', 'Tejash va investitsiya', 'Ko‘ngilxushlik', 'Qarz to‘lash'], en: ['Needs', 'Saving and investing', 'Wants', 'Debt payments'] }, answer: 1 },
            { q: { uz: 'Byudjet yuritishning eng muhim odati?', en: 'The most important habit for a budget?' },
              options: { uz: ['Katta hisob dasturi xarid qilish', 'Har kuni yozib borish', 'Faqat oy oxirida tekshirish', 'Xarajotni o‘ylamaslik'], en: ['Buying expensive software', 'Writing things down daily', 'Checking only at month end', 'Not thinking about spending'] }, answer: 1 },
            { q: { uz: 'Agar xarajot daromaddan katta bo‘lsa, birinchi narsa?', en: 'If spending exceeds income, the first step?' },
              options: { uz: ['Yangi kredit olish', 'Farqni topib kichik xarajotni kesish', 'Ijara to‘lovni to‘xtatish', 'Hech nima qilmaslik'], en: ['Take a new loan', 'Find the gap and cut a small expense', 'Stop paying rent', 'Do nothing'] }, answer: 1 },
          ],
        },
      },
      {
        xp: 60,
        content: {
          title: { uz: 'Tejamkorlik va «favqulodta pul»', en: 'Saving habits and the emergency fund' },
          sections: [
            { h: { uz: 'Nega avval o‘zingizga to‘laysiz?', en: 'Why pay yourself first?' }, body: {
              uz: 'Tushum olgan kuningizok daromadning bir qismini (masalan 10%) alohida hisobga o‘tkazing. Qolgan pul bilan yashasangiz ham bo‘ladi — miya tez moslashadi. «Oxirida qolgani tejamak» deyish ko‘p odamda ishlamaydi, chunki oxirda hech narsa qolmaydi.',
              en: 'On the very day income arrives, move a slice (say 10%) to a separate account. You will adapt to living on the rest — the brain adjusts fast. “Saving what is left over” fails for most people because nothing is left.',
            } },
            { h: { uz: 'Favqulodta jamg‘arma', en: 'The emergency fund' }, body: {
              uz: 'Maqsad: 3–6 oylik asosiy xarajot (ovqat, ijara, transport). Bu pul investitsiya uchun emas — ishdan bo‘shash, sog‘liq yoki oilada kutilmagan holatlar uchun. U oson olinadigan hisobda yotishi kerak, lekin kunlik karta bilan aralashtirilmasligi kerak.',
              en: 'Target: 3–6 months of essential expenses (food, rent, transport). This money is not for investing — it is for job loss, health issues or family surprises. Keep it in an easy-access account, separate from your daily card.',
            } },
            { h: { uz: 'Kuchli odat: avtomatlashtirish', en: 'The strong habit: automation' }, body: {
              uz: 'Bank ilovasida «qolgan pulni o‘tkazish» qoidasini yoqing yoki har oyning 1-sanasida eslatma qo‘ying. Tejamkorka vijdon masalasi emas, tizim masalasi: qarorni bir marta qabul qilib, keyin takrorlamang.',
              en: 'Turn on an automatic sweep rule in your banking app, or set a reminder for the 1st of every month. Saving is a system, not willpower: decide once and never re-decide.',
            } },
          ],
          quiz: [
            { q: { uz: 'Favqulodta jamg‘arma qancha bo‘lishi kerak?', en: 'How big should an emergency fund be?' },
              options: { uz: ['Bir haftalik xarajot', '3–6 oylik asosiy xarajot', 'Bir yillik daromad', 'Hech qancha'], en: ['One week of expenses', '3–6 months of essentials', 'A year of income', 'Nothing'] }, answer: 1 },
            { q: { uz: '«Avval o‘ziga to‘lash» nima degani?', en: 'What does “pay yourself first” mean?' },
              options: { uz: ['Ovqatni oxirida olish', 'Daromad kelgan kuni tejashga pul ajratish', 'Qarzni oxirida to‘lash', 'Oylikni oldindan olish'], en: ['Eating last', 'Moving savings out on payday', 'Paying debt last', 'Getting salary in advance'] }, answer: 1 },
            { q: { uz: 'Favqulodta pulni qayerda saqlash kerak?', en: 'Where should emergency money sit?' },
              options: { uz: ['Aksiyalarda', 'Kunlik kartada', 'Oson olinadigan alohida hisobda', 'Naqd uyda yotoq ostida'], en: ['In stocks', 'On the daily card', 'In a separate easy-access account', 'Cash under the bed'] }, answer: 2 },
          ],
        },
      },
      {
        xp: 70,
        content: {
          title: { uz: 'Foiz va qarz tuzoqlari', en: 'Interest and debt traps' },
          sections: [
            { h: { uz: 'Oddiy va murakkab foiz', en: 'Simple vs compound interest' }, body: {
              uz: 'Murakkab foiz — foiz ustidan foiz. Tejamkorlikda u do‘stingiz (pul pulni o‘sadi), qarzda esa dushmaningiz. Mikrokreditlarda yillik foiz 2–3 barobar «oylik 2%» kabi beriladi — yillik hisoblab ko‘ring: 2% x 12 = 24%+ yillik, ko‘p rasmiy bank kreditidan qimmat.',
              en: 'Compound interest is interest on interest. In savings it is your friend, in debt your enemy. Microloans often advertise “only 2% monthly” — annualise it: 2% x 12 = 24%+ per year, often costlier than a normal bank loan.',
            } },
            { h: { uz: 'Qarz olishdan oldin 3 savol', en: 'Three questions before borrowing' }, body: {
              uz: '1) Bu qarz daromad keltiradimi (ta’lim, asbob) yoki faqat iste’molmi (telefon)? 2) Umumiy qaytarish summasi qancha bo‘ladi? 3) Agar daromad 1 oy to‘xtasa, to‘lay olamanmi? Uchtasiga ham aniq javob bera olmasangiz — olmang.',
              en: '1) Does this debt create income (education, tools) or is it pure consumption (a phone)? 2) What is the total repayment amount? 3) If income stops for one month, can I still pay? If you cannot answer all three clearly — do not borrow.',
            } },
            { h: { uz: 'Aldash belgilari', en: 'Red flags' }, body: {
              uz: '«Bugun oxirgi chegirma», foizni yashirish, oldindan «komissiya» olish, ro‘yxatdan o‘tmagan suyuqlikdan qarz taklif qilish — bularning barchasida to‘xtang. Qonuniy kreditor har doim yillik foiz (GSYFK)ni yozma ravishda ko‘rsatadi. Har qanday shartnomani imzolashdan oldin mutaxassis bilan tekshirting — bu maslahat yuridik maslahat emas.',
              en: '“Last day discount”, hidden interest, upfront “fees”, loans from unregistered sources — stop at all of these. A legitimate lender always shows the annual rate (APR) in writing. Have any contract checked by a licensed professional before signing — this is not legal advice.',
            } },
          ],
          quiz: [
            { q: { uz: 'Mikrokredit «oyiga 2%» — yillik taxminan?', en: 'A microloan at “2% monthly” is roughly what per year?' },
              options: { uz: ['2%', '12%', '24% yoki undan ko‘p', '0%'], en: ['2%', '12%', '24% or more', '0%'] }, answer: 2 },
            { q: { uz: 'Qaysi qarz oqilona hisoblanadi?', en: 'Which debt can be reasonable?' },
              options: { uz: ['Yangi telefon uchun', 'Daromad keltiradigan ta’lim/asbob uchun', 'Bayram uchun', 'Do‘stga ko‘rinish uchun'], en: ['For a new phone', 'For education or tools that earn income', 'For a holiday', 'To impress friends'] }, answer: 1 },
            { q: { uz: 'Qonuniy kreditor nima ko‘rsatishi shart?', en: 'A legitimate lender must always show?' },
              options: { uz: ['Faqat oylik to‘lovni', 'Yillik foiz stavkasini yozma holda', 'Hech narsa', 'Faqat Instagram reklamasi'], en: ['Only the monthly payment', 'The annual rate in writing', 'Nothing', 'Only an Instagram ad'] }, answer: 1 },
          ],
        },
      },
    ],
  },
  {
    code: 'cross-border-transfer',
    sort: 2,
    title: { uz: 'Birinchi xalqaro pul o‘tkazmasi', en: 'First cross-border transfer' },
    description: {
      uz: 'Pulni xavfsiz va arzon yuborish: komissiyalar, kurslar, hujjatlar.',
      en: 'Send money safely and cheaply: fees, exchange rates, documents.',
    },
    lessons: [
      {
        xp: 50,
        content: {
          title: { uz: 'O‘tkazma narxi qanday shakllanadi', en: 'What a transfer really costs' },
          sections: [
            { h: { uz: 'Uch qatlamli narx', en: 'The three-layer price' }, body: {
              uz: 'Haqiqiy narx = aniq komissiya + valyuta kursi farqi (markup) + qabul qiluvchi bankning yashirin to‘lovi. Kurs farqi ko‘pincha eng katta qism: «0 komissiya» degan e’londa kurs 3–5% yomon bo‘lishi mumkin. Doim umumiy «qabul qilinadigan summani» solishtiring.',
              en: 'The real price = visible fee + exchange rate markup + the receiving bank\u2019s hidden charge. The rate markup is usually the biggest part: an ad saying “zero fees” can hide a 3–5% worse rate. Always compare the final received amount, nothing else.',
            } },
            { h: { uz: 'SWIFT, karta va hamyonlar', en: 'SWIFT, cards and wallets' }, body: {
              uz: 'SWIFT — ishonchli, lekin sekin (1–5 kun) va qat’iy rekvizitlar talab qiladi (IBAN, BIC/SWIFT). Karta orqali o‘tkazish tez, lekin kurs markup baland. Payoneer/USDT kabi hamyonlar freelancerlar orasida keng tarqalgan, ammo ularning o‘z xatarlari bor. O‘zbekistonda bojsiz limitlar va valyuta qoidalari o‘zgaradi — joriy holatni bank yoki rasmiy manbadan tekshiring.',
              en: 'SWIFT is reliable but slow (1–5 days) and demands exact details (IBAN, BIC/SWIFT). Card transfers are fast but carry a high rate markup. Wallets like Payoneer are common among freelancers but carry their own risks. In Uzbekistan limits and currency rules change — verify current rules with your bank or an official source, and with a licensed professional for anything material.',
            } },
            { h: { uz: 'Amaliy maslahat', en: 'Practical tip' }, body: {
              uz: 'Yuborishdan oldin kichik summani (masalan $20) sinib ko‘ring: kursni va yetib kelgan summani o‘lchang. Keyin katta summani xuddi shu kanal orqali yuboring. Bu «test o‘tkazma» texnikasi professional treyderlar va XOR kabi mutaxassislarda ham standart amaliyot.',
              en: 'Before the big amount, send a small one (say $20) as a test: measure the rate and the received amount. Then send the real amount through the same channel. This “test transfer” technique is standard practice for professionals too.',
            } },
          ],
          quiz: [
            { q: { uz: '«0 komissiya» o‘tkazmada eng katta yashirin xarajat odatda?', en: 'The biggest hidden cost in a “zero fee” transfer is usually?' },
              options: { uz: ['Pochta xaraji', 'Valyuta kursi farqi', 'Qog‘oz narxi', 'Soliq'], en: ['Postage', 'The exchange rate markup', 'Paper cost', 'Tax'] }, answer: 1 },
            { q: { uz: 'SWIFT o‘tkazma necha kunda yetadi?', en: 'A SWIFT transfer typically arrives in?' },
              options: { uz: ['Bir necha daqiqa', '1–5 kun', '1 oy', '1 yil'], en: ['Minutes', '1–5 days', 'A month', 'A year'] }, answer: 1 },
            { q: { uz: 'Katta summadan oldin nima qilish kerak?', en: 'What should you do before a large transfer?' },
              options: { uz: ['Hech narsa', 'Kichik sinov o‘tkazmasi yuborish', 'Faqat reklamaga ishonish', 'Kursni so‘ramaslik'], en: ['Nothing', 'Send a small test transfer', 'Trust the ad', 'Not ask about the rate'] }, answer: 1 },
          ],
        },
      },
      {
        xp: 60,
        content: {
          title: { uz: 'Xizmatlarni solishtirish', en: 'Comparing providers' },
          sections: [
            { h: { uz: 'To‘rt mezon', en: 'Four criteria' }, body: {
              uz: '1) Yetib keladigan summa (barcha xarajatlardan keyin), 2) Tezlik, 3) Huquqiy himoya (rasmiylashtirilganligi, litsenziyasi), 4) Qabul qilish usuli (bank hisobmi, naqdmi, hamyonmi). Reklamani emas, shu to‘rtta raqamni jadvalga yozing.',
              en: '1) The final received amount (after all costs), 2) Speed, 3) Legal protection (licensed, documented), 4) How the money is received (bank account, cash, wallet). Ignore ads — write these four numbers into a table.',
            } },
            { h: { uz: 'O‘zbekiston konteksti', en: 'The Uzbekistan context' }, body: {
              uz: 'Mamlakat ichida (milliy valyuta) pul o‘tkazish uchun mahalliy tizimlar qulay. Xalqaro o‘tkazmalar uchun: bank SWIFT, xalqaro pul o‘tkazish tizimlari va raqamli hamyonlar mavjud. Har biri uchun kirim summasini va hujjatlarni oldindon bilib oling — qoidalarni tafsilotlari O‘zbekiston Respublikasi Markaziy banki va banklarning rasmiy manbalarida tekshiriladi.',
              en: 'For domestic transfers local rails are convenient. For international transfers you have bank SWIFT, international money transfer systems and digital wallets. For each, learn the received amount and required documents in advance — check the details against official sources such as the Central Bank of Uzbekistan and your bank, and verify anything material with a licensed professional.',
            } },
            { h: { uz: 'Keng tarqalgan xatolar', en: 'Common mistakes' }, body: {
              uz: 'To‘g‘ri ismda emas, «taxminiy» ismda yuborish (qaytib keladi va vaqt yo‘qoladi), BIC yoki hisob raqamda bitta xato (pul «osilib qoladi»), va kursni so‘ramaslik. Har doim qabul qiluvchidan rasmiy rekvizitlarni PDF/rasm ko‘rinishida oling va tekshirib yozing.',
              en: 'Sending to a “roughly right” name (it bounces back and you lose days), one wrong digit in the BIC or account (money hangs in limbo), and never asking the rate. Always get the receiver\u2019s official details as a PDF/image and copy them carefully.',
            } },
          ],
          quiz: [
            { q: { uz: 'Eng to‘g‘ri solishtirish mezoni?', en: 'The fairest comparison criterion is?' },
              options: { uz: ['Reklama chiroyliligi', 'Yetib keladigan yakuniy summa', 'Ilovaning yulduzchasi', 'Tanish tavsiyasi'], en: ['Nice advertising', 'The final received amount', 'App star rating', 'A friend\u2019s recommendation'] }, answer: 1 },
            { q: { uz: 'Hisob raqamda bitta raqam xato bo‘lsa nima bo‘ladi?', en: 'What happens if one account digit is wrong?' },
              options: { uz: ['Hech narsa', 'Pul kechikadi yoki qaytadi', 'Bank darhol tuzatadi', 'O‘tkazma tezlashadi'], en: ['Nothing', 'Money is delayed or returned', 'The bank fixes it instantly', 'The transfer speeds up'] }, answer: 1 },
            { q: { uz: 'Qabul qiluvchi rekvizitlarini qanday olish kerak?', en: 'How should you receive the beneficiary\u2019s details?' },
              options: { uz: ['Og‘zaki', 'SMS bilan', 'Rasmiy hujjat/PDF ko‘rinishida', 'Telefon orqali'], en: ['Verbally', 'By SMS', 'As an official document/PDF', 'Over the phone'] }, answer: 2 },
          ],
        },
      },
      {
        xp: 70,
        content: {
          title: { uz: 'Xavfsizlik, KYC va hujjatlar', en: 'Safety, KYC and documents' },
          sections: [
            { h: { uz: 'KYC nima va nega kerak', en: 'What KYC is and why it exists' }, body: {
              uz: 'KYC (Know Your Customer) — pul yuvishga qarshi kurashning bir qismi. Pasport yoki ID talab qilinishi — bu «bezovtalik» emas, balki sizning pulingiz himoyasi. KYCni so‘ramaydigan kanallar — qora bozor belgisi.',
              en: 'KYC (Know Your Customer) is part of anti-money-laundering rules. Being asked for a passport or ID is not harassment — it is protection for your money. A channel that never asks for KYC is a black-market signal.',
            } },
            { h: { uz: 'Firibgarlikdan himoya', en: 'Protecting yourself from fraud' }, body: {
              uz: 'Hech qachon «kod SMS»ni, kartangiz raqamini yoki pul o‘tkazma tasdiqlash kodini kimsmga bermang — hatto «bank xodimi» bo‘lsa ham. Bank sizdan kod so‘ramaydi. Shoshiltirilgan «hoziroq yuboring» — firibgarlikning asosiy quroli. «Investitsiya» taklifida kafolatlangan 10%+ oylik daromad — bu deyarli doim firibgarlik.',
              en: 'Never share an SMS code, your card number or a transfer confirmation code with anyone — not even a “bank officer”. Banks never ask for codes. Urgency (“send it right now”) is a fraudster\u2019s main tool. Any “investment” promising a guaranteed 10%+ monthly return is almost always a scam.',
            } },
            { h: { uz: 'Dalillarni saqlash', en: 'Keep the receipts' }, body: {
              uz: 'Har bir o‘tkazmadan keyin kvitansiyani (chech/PDF) saqlang va qabul qiluvchiga xabar yuboring. Nizo bo‘lsa, dalil — kvitansiyadagi raqamlar (data, summa, tranzaksiya ID). Bu materialyuridik masala bo‘lsa — yuridik maslahatchiga murojaat qiling; bu ta’lim darsi, maslahat emas.',
              en: 'After every transfer, keep the receipt (screenshot/PDF) and notify the receiver. In a dispute, evidence is the numbers on the receipt (date, amount, transaction ID). If it becomes a legal matter, consult a licensed legal professional — this lesson is education, not advice.',
            } },
          ],
          quiz: [
            { q: { uz: '«Bank xodimi» SMS kodni so‘rasachi?', en: 'A “bank officer” asks for your SMS code. You…' },
              options: { uz: ['Berasiz', 'Hech qachon bermaysiz', 'Do‘stingizga so‘raysiz', 'Yarimini berasiz'], en: ['Give it', 'Never give it', 'Ask a friend', 'Give half of it'] }, answer: 1 },
            { q: { uz: 'KYC talab qilmas kanal bu…', en: 'A channel that never asks for KYC is…' },
              options: { uz: ['Zamonaviy', 'Qora bozor belgisi', 'Arzon', 'Rasmiy'], en: ['Modern', 'A black-market signal', 'Cheap', 'Official'] }, answer: 1 },
            { q: { uz: 'Nizo bo‘lsa asosiy dalil nima?', en: 'In a dispute, the main evidence is?' },
              options: { uz: ['Og‘zaki so‘z', 'Kvitansiyadagi raqamlar', 'Reklama', 'Instagram post'], en: ['Spoken words', 'The numbers on the receipt', 'Advertising', 'An Instagram post'] }, answer: 1 },
          ],
        },
      },
    ],
  },
  {
    code: 'freelancer-onboarding',
    sort: 3,
    title: { uz: 'Freelancer sifatida boshlash', en: 'Freelancer onboarding' },
    description: {
      uz: 'Birinchi xorijiy mijoz, to‘lov va rasmiylashtirish asoslari.',
      en: 'Your first foreign client, getting paid and going official.',
    },
    lessons: [
      {
        xp: 50,
        content: {
          title: { uz: 'Birinchi xorijiy mijoz', en: 'Your first foreign client' },
          sections: [
            { h: { uz: 'Qayerdan topiladi', en: 'Where to find one' }, body: {
              uz: 'Upwork, Fiverr, Toptal kabi platformalar boshlash uchun eng oson: to‘lov himoyasi va arbitraj bor. LinkedIn va mahalliy Telegram guruhlari ham samarali. Birinchi 3 tashrifingizda hech qachon narxni birinchi gapga aylantirmang — mijozning muammosini tushunishdan boshlang.',
              en: 'Platforms like Upwork, Fiverr and Toptal are the easiest start: payment protection and arbitration exist. LinkedIn and local Telegram groups work too. In your first conversations never lead with price — start by understanding the client\u2019s problem.',
            } },
            { h: { uz: 'Kichik boshlang', en: 'Start small' }, body: {
              uz: 'Birinchi shartnomani kichiqqagina oling (masalan $100–300 loyiha). Maqsad — pul emas, izohli profil va portfolio. Kichik loyihada xato qilsangiz ham tikiladigan bo‘ladi. Har bir loyihadan mijoz izohini so‘rang — izohlar sizning «rezyume»ngiz.',
              en: 'Make your first contract small (say a $100–300 project). The goal is not money but a reviewed profile and portfolio. Small projects mean recoverable mistakes. Always ask for a review after delivery — reviews become your résumé.',
            } },
            { h: { uz: 'Juda arzon bo‘lmang', en: 'Do not race to the bottom' }, body: {
              uz: '$1/soat narx oxirida yo‘q: platforma komissiyasi, valyuta o‘girish va soliqdan keyin qoldiq juda kichik. O‘zingizning minimal stavkangizni oldindan belgilang va undan past tushmang. Arzon mijozlar ko‘p — eng qimmat narsa sizning vaqtingiz.',
              en: 'A $1/hour rate is a dead end: after platform fees, FX conversion and taxes almost nothing remains. Set your minimum rate beforehand and never go below it. Cheap clients are everywhere — your scarcest resource is time.',
            } },
          ],
          quiz: [
            { q: { uz: 'Platformalarda boshlash uchun eng yaxshi sabab?', en: 'Best reason to start on platforms?' },
              options: { uz: ['Ko‘p pul', 'To‘lov himoyasi va arbitraj', 'Reklama', 'Oson'], en: ['High pay', 'Payment protection and arbitration', 'Advertising', 'Easy'] }, answer: 1 },
            { q: { uz: 'Birinchi loyiha qanday bo‘lishi kerak?', en: 'The first project should be?' },
              options: { uz: ['Juda katta', 'Kichik ($100–300)', 'Bepul', 'Bir yillik'], en: ['Very large', 'Small ($100–300)', 'Free', 'Year-long'] }, answer: 1 },
            { q: { uz: 'Eng qimnat resurs?', en: 'Your scarcest resource?' },
              options: { uz: ['Pul', 'Vaqtingiz', 'Profil rasmi', 'Wi-Fi'], en: ['Money', 'Your time', 'Profile photo', 'Wi-Fi'] }, answer: 1 },
          ],
        },
      },
      {
        xp: 60,
        content: {
          title: { uz: 'Invoys va pul olish', en: 'Invoices and getting paid' },
          sections: [
            { h: { uz: 'Invoys elementlari', en: 'Invoice essentials' }, body: {
              uz: 'Yaroqli invoysda bo‘lishi shart: sizning to‘liq ism va manzilingiz, mijoz kompaniyasi nomi va manzili, invoys raqami va sanasi, xizmat tavsifi, summa va valyuta, to‘lash muddati, to‘lov rekvizitlari. Uzoq muddatli munosabat uchun hujjat tartibi — professional ishonch belgisi.',
              en: 'A proper invoice must contain: your full name and address, the client company name and address, invoice number and date, service description, amount and currency, payment due date, and payment details. Document discipline is a signal of professional trust.',
            } },
            { h: { uz: 'Pulni olish usullari', en: 'How the money arrives' }, body: {
              uz: 'Payoneer yoki platformaning o‘z to‘lov tizimi — freelance uchun eng soddq. Bank SWIFT — katta summa va to‘g‘ridan-to‘g‘ri mijozlar uchun, lekin rekvizitlar va vaqt talab qiladi. Har bir kanalning umumiy xarajatini (komissiya + kurs) hisoblab chiqqandan keyin tanlang — 1% farq yillab $1000+ farqni beradi.',
              en: 'Payoneer or the platform\u2019s own payout is simplest for freelancing. Bank SWIFT is for larger amounts and direct clients, but requires exact details and time. Compute the total cost (fee + rate) of each channel before choosing — a 1% difference can mean $1,000+ a year.',
            } },
            { h: { uz: 'To‘lanmagan invoys', en: 'When an invoice is not paid' }, body: {
              uz: 'Muddat o‘tgan kuni yodlatma yuboring (odob bilan, qat’iy). 7 kun o‘tsa — ishni to‘xtatib, platforma arbitrajiga yoki shartnomadagi nizolarni hal qilish tartibiga o‘tish haqida xabar bering. Og‘zaki kelishuvlar qog‘ozsiz qimmat bo‘ladi — hammasi yozma bo‘lsin. Yuridik qadam kerak bo‘lsa — litsenziyalangan yurist bilan tekshiring; bu dars maslahat emas.',
              en: 'Send a polite but firm reminder the day after the due date. After 7 days, pause work and say you will escalate to platform arbitration or the contract\u2019s dispute process. Verbal agreements are expensive without paper — keep everything in writing. For legal escalation, verify steps with a licensed lawyer; this is education, not legal advice.',
            } },
          ],
          quiz: [
            { q: { uz: 'Invoysda bo‘lishi shart bo‘lgan narsa?', en: 'What must an invoice contain?' },
              options: { uz: ['Faqat summa', 'Invoys raqami, sana, summa, muddat, rekvizitlar', 'Faqat emoji', 'Faqat ism'], en: ['Only the amount', 'Invoice number, date, amount, due date, payment details', 'Only emojis', 'Only a name'] }, answer: 1 },
            { q: { uz: 'Muddat o‘tgan kuni nima qilasiz?', en: 'The day after the due date you…' },
              options: { uz: ['Jimgina kutadi', 'Odob bilan yodlatma yuboradi', 'Ishni davom ettiradi', 'Ochko‘z bo‘ladi'], en: ['Wait silently', 'Send a polite reminder', 'Keep working', 'Get angry publicly'] }, answer: 1 },
            { q: { uz: 'Og‘zaki kelishuvlar…', en: 'Verbal agreements are…' },
              options: { uz: ['Kuchli', 'Qog‘ozsiz qimmat', 'Qonuniy', 'Tezkor'], en: ['Strong', 'Expensive without paper', 'Lawful', 'Fast'] }, answer: 1 },
          ],
        },
      },
      {
        xp: 70,
        content: {
          title: { uz: 'Rasmiylashtirish: soliq va ro‘yxatdan o‘tish asoslari', en: 'Going official: tax and registration basics' },
          sections: [
            { h: { uz: 'Nega rasmiy bo‘lish kerak', en: 'Why go official' }, body: {
              uz: 'Rasmiy daromad — visa/homiylik uchun isbot, bankda katta kirimlarni asoslash, kredit olish imkoni va platformalarning talabi (ba’zilari soliq ma’lumotini so‘raydi). Norasmiy ishlab ko‘p « tejash » pul oxirida jarima yoki blokka aylanishi mumkin.',
              en: 'Official income is proof for visas and sponsorships, an explanation for large bank deposits, access to credit, and sometimes a platform requirement (some ask for tax records). Saving taxes informally can end as a fine or a blocked account.',
            } },
            { h: { uz: 'O‘zbekistondagi yo‘llar (2019–2026 holatiga)', en: 'Options in Uzbekistan (as of recent years)' }, body: {
              uz: 'O‘zbekistonda yagona ijrova/mul tijorat agentligi (IT Park) orqali IT xizmat eksporti uchun maxsus rejimlar, yakka tartibdagi tadbirkor (YATT) va MChJ mavjud. Har birining soliq stavkasi va hisoboti farq qiladi va qoidalar tez-tez o‘zgaradi. Bu dars faqat umumiy yo‘nalish — aniq stavka va tartibni soliq maslahatchisi yoki rasmiy manbadan tekshiring: bu soliq maslahati emas.',
              en: 'Uzbekistan offers special regimes for IT service exports via IT Park, sole-proprietor status (YATT), and LLCs. Tax rates and reporting differ for each and rules change often. This lesson only points at the options — verify the exact rate and procedure with a tax adviser or an official source: this is not tax advice.',
            } },
            { h: { uz: 'Harakat rejasi', en: 'Your action plan' }, body: {
              uz: '1) 1 oy kirimingizni yozib chiqing. 2) IT Park / YATT / MChJ shartlarini rasmiy manbadan oling. 3) Soliq maslahatchisi bilan 1 soat maslahat oling — bu xarajat,Jarima qaraganda arzon. 4) Tanlangan rejimda birinchi chorak hisobotini o‘zingiz tekshirib yuboring. Muhim qaror har doim yozma va mutaxassis tekshiruvidan keyin bo‘lsin.',
              en: '1) Write down one month of income. 2) Get the current terms for IT Park / sole-proprietor / LLC from official sources. 3) Buy one hour with a tax adviser — it is cheaper than a fine. 4) File your first quarterly report carefully and review it. Material decisions should always be written down and checked by a licensed professional.',
            } },
          ],
          quiz: [
            { q: { uz: 'Rasmiy daromad nima uchun kerak (bitta sabab)?', en: 'One reason official income matters?' },
              options: { uz: ['Reklama uchun', 'Bank kirimlarini asoslash va kredit uchun', 'Instagram uchun', 'Hech narsa uchun'], en: ['Advertising', 'Explaining bank deposits and getting credit', 'Instagram', 'No reason'] }, answer: 1 },
            { q: { uz: 'Soliq rejimini tanlashdan oldin nima qilish kerak?', en: 'Before choosing a tax regime you should…' },
              options: { uz: ['Do‘stga so‘rash', 'Litsenziyalangan maslahatchi bilan tekshirish', 'Reklamaga ishonish', 'Tanga tashlash'], en: ['Ask a friend', 'Verify with a licensed adviser', 'Trust an ad', 'Flip a coin'] }, answer: 1 },
            { q: { uz: 'Soliq qoidalari qanday?', en: 'Tax rules are…' },
              options: { uz: ['Abadiy o‘zgarmas', 'Tez-tez o‘zgaradi', 'Faqat 2020 uchun', 'Sirlangan'], en: ['Eternal and unchanging', 'Changing frequently', 'Only for 2020', 'Secret'] }, answer: 1 },
          ],
        },
      },
    ],
  },
];

const SEED_BADGES = [
  { code: 'first-lesson', sort: 1, rule: { type: 'lessons_completed', value: 1 },
    title: { uz: 'Birinchi qadam', en: 'First step' },
    description: { uz: 'Birinchi darsni tugatdingiz — eng qiyin qadam ortda.', en: 'You finished your first lesson — the hardest step is behind you.' } },
  { code: 'streak-3', sort: 2, rule: { type: 'streak_days', value: 3 },
    title: { uz: '3 kunlik olov', en: '3-day flame' },
    description: { uz: 'Uch kun ketma-ket o‘qidingiz.', en: 'Three days of learning in a row.' } },
  { code: 'streak-7', sort: 3, rule: { type: 'streak_days', value: 7 },
    title: { uz: 'Haftalik odat', en: 'Weekly habit' },
    description: { uz: 'Yetti kun ketma-ket — bu allaqachon odat.', en: 'Seven days straight — this is a habit now.' } },
  { code: 'module-finisher', sort: 4, rule: { type: 'module_completed', value: 1 },
    title: { uz: 'Modul ustasi', en: 'Module finisher' },
    description: { uz: 'Bir butun modulni tugatdingiz.', en: 'You completed a full module.' } },
  { code: 'level-5', sort: 5, rule: { type: 'xp_level', value: 5 },
    title: { uz: '5-daraja', en: 'Level 5' },
    description: { uz: 'Beshinchi darajaga yetib keldingiz.', en: 'You reached level 5.' } },
];

function seed() {
  const hasModules = db.prepare('SELECT COUNT(*) AS n FROM modules').get().n > 0;
  if (hasModules) return;
  const insertModule = db.prepare('INSERT INTO modules (code, sort, title_json, description_json) VALUES (?, ?, ?, ?)');
  const insertLesson = db.prepare('INSERT INTO lessons (module_id, sort, xp, content_json) VALUES (?, ?, ?, ?)');
  const insertBadge = db.prepare('INSERT INTO badges (code, sort, title_json, description_json, rule_json) VALUES (?, ?, ?, ?, ?)');
  const run = db.transaction(() => {
    for (const m of SEED_MODULES) {
    const info = insertModule.run(m.code, m.sort, JSON.stringify(m.title), JSON.stringify(m.description));
      m.lessons.forEach((l, i) => insertLesson.run(info.lastInsertRowid, i + 1, l.xp, JSON.stringify(l.content)));
    }
    for (const b of SEED_BADGES) {
      insertBadge.run(b.code, b.sort, JSON.stringify(b.title), JSON.stringify(b.description), JSON.stringify(b.rule));
    }
  });
  run();
  console.log('[althera] seeded 3 modules, 9 lessons, 5 badges');
}

migrate();
seed();

module.exports = { db, audit };
