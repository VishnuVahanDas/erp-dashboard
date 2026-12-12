/* The payslip as an A4 document on the company letterhead, for print / "Save as PDF". */

import { createPortal } from 'react-dom';
import logo from './assets/vyom-logo.png';

/** Letterhead details, as on the company's official letterhead. */
export const COMPANY = {
  name: 'Vyom Drones Private Limited',
  address: ['380 C P Colony, Morar', 'Gwalior, M.P. 474006'],
  phone: '+91-9403857399',
  email: 'info@vyomdrones.in',
};

// same formats as payroll.jsx (kept here so this module stands alone)
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const less = (n) => (n ? `− ${money(n)}` : money(0));
const hrs = (n) => `${Math.round(Number(n || 0) * 100) / 100} h`;
const days = (d) => `${Math.round(d * 100) / 100} day${d > 1 ? 's' : ''}`;
const monthName = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateLong = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/* ------------------------------------------------------- amount in words */

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ''));
const three = (n) => [Math.floor(n / 100) ? `${ONES[Math.floor(n / 100)]} Hundred` : '', n % 100 ? two(n % 100) : ''].filter(Boolean).join(' ');

/** Indian numbering: crore, lakh, thousand. */
function words(n) {
  if (n === 0) return 'Zero';
  const crore = Math.floor(n / 1e7), lakh = Math.floor(n / 1e5) % 100, thousand = Math.floor(n / 1000) % 100, rest = n % 1000;
  return [crore ? `${words(crore)} Crore` : '', lakh ? `${two(lakh)} Lakh` : '', thousand ? `${two(thousand)} Thousand` : '',
    rest ? three(rest) : ''].filter(Boolean).join(' ');
}

/** 12345.5 -> "Rupees Twelve Thousand Three Hundred Forty Five and Fifty Paise Only". */
export function rupeesInWords(amount) {
  const paise = Math.round(Math.max(0, Number(amount) || 0) * 100);
  const r = Math.floor(paise / 100), p = paise % 100;
  return `Rupees ${words(r)}${p ? ` and ${two(p)} Paise` : ''} Only`;
}

/* --------------------------------------------------------------- figures */

/**
 * A payslip line's figures, the same on screen (payroll.jsx) and on paper. Gross salary = basic + HRA +
 * other allowance for the full month. CTC is yearly, from the server (PayrollRules.annualCtc):
 * 12 × (gross salary + employer EPF + gratuity) + variable pay & indirect benefits (a year). The month's
 * bonus is a payout, not part of it. Net pay is the server's p.net: max(0, gross - cut - PF - misc) +
 * overtime + bonus, so capped says the deductions ate the whole pay part.
 */
export function slipAmounts(p) {
  const bonus = Number(p.bonus) || 0, pf = Number(p.pf) || 0, misc = Number(p.miscellaneous) || 0;
  const overtime = Number(p.overtimePay) || 0;
  const employerPf = Number(p.employerPf) || 0, gratuity = Number(p.gratuity) || 0, variablePay = Number(p.variablePay) || 0;
  const grossSalary = p.basic + p.hra + p.otherAllowance;
  return {
    bonus, pf, misc, overtime, grossSalary, employerPf, gratuity, variablePay,
    annualCtc: p.annualCtc ?? 12 * (grossSalary + employerPf + gratuity) + variablePay,
    totalEarnings: p.gross + overtime + bonus,
    totalDeductions: p.cut + pf + misc,
    capped: p.gross - p.cut - pf - misc < 0,
  };
}

/** The CTC structure, [label, a month, a year]; a month is null for what is only given per year. */
export const ctcRows = (a) => [
  ['Gross salary (basic + HRA + other allowance)', a.grossSalary, 12 * a.grossSalary],
  ['Employer contribution · EPF', a.employerPf, 12 * a.employerPf],
  ['Employer contribution · Gratuity', a.gratuity, 12 * a.gratuity],
  ['Variable pay & indirect benefits', null, a.variablePay],
];

/* -------------------------------------------------------------- document */

const PhoneIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="1" width="8" height="14" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M7 12.5h2" stroke="currentColor" strokeWidth="1.4" /></svg>
);
const MailIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3.5" width="13" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M2 4.5l6 4.5 6-4.5" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
);

/**
 * One payslip line (from /api/payroll/my) as an A4 page. enrollNumber: the employee's device id
 * (shown when known). Pure markup: no state, no effects.
 */
export function PayslipDocument({ p, enrollNumber, employeeCode, generatedOn = new Date() }) {
  const [y, m] = p.month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const prorated = p.gross < p.fullGross;
  const correction = Number(p.correctionHours) || 0;
  const a = slipAmounts(p);

  // every head is listed, at 0.00 when it doesn't apply this month
  const earnings = [
    ['Basic', p.basic],
    ['House rent allowance (HRA)', p.hra],
    ['Other allowance', p.otherAllowance],
    ...(prorated ? [['Joined mid-month (not payable)', -(p.fullGross - p.gross)]] : []),
    ['Bonus', a.bonus],
    [a.overtime > 0 ? `Overtime · ${days(p.overtimeDays)} × ${money(p.dayRate)}` : 'Overtime', a.overtime],
  ];
  const deductions = [
    [`Cut · ${hrs(Math.max(0, p.missedHours + correction))} × ${money(p.hourRate)}`, p.cut],
    ['Provident Fund (PF)', a.pf],
    ['Miscellaneous', a.misc],
  ];
  const rows = Math.max(earnings.length, deductions.length);

  return (
    <article className="slip">
      <header className="slip-lh">
        <div className="slip-co">
          <h1>{COMPANY.name}</h1>
          {COMPANY.address.map((l) => <p key={l}>{l}</p>)}
          <div className="slip-contact">
            <span><PhoneIcon />{COMPANY.phone}</span>
            <span><MailIcon />{COMPANY.email}</span>
          </div>
        </div>
        <img className="slip-logo" src={logo} alt="Vyom Drones" />
      </header>

      <div className="slip-title">
        <div>
          <h2>PAYSLIP</h2>
          <span>for the month of {monthName(p.month)}</span>
        </div>
        <span className="slip-status">{p.paidOn ? `Paid on ${dateLong(p.paidOn)}` : 'Finalized · payment pending'}</span>
      </div>

      <table className="slip-info">
        <tbody>
          <tr><th>Employee name</th><td>{p.name}</td><th>Employee ID</th><td>{employeeCode || p.accountId}</td></tr>
          <tr><th>Email</th><td>{p.email}</td><th>Device ID</th><td>{enrollNumber ?? '—'}</td></tr>
          <tr><th>Pay period</th><td>1 – {lastDay} {monthName(p.month)}</td><th>Working days counted</th><td>{p.workingDays}</td></tr>
        </tbody>
      </table>

      <table className="slip-sum">
        <thead>
          <tr><th>Gross / month</th><th>Bonus</th><th>Cut</th><th>PF + misc.</th><th>Net pay</th><th>Annual CTC</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>{money(a.grossSalary)}</td>
            <td>{money(a.bonus)}</td>
            <td>{less(p.cut)}</td>
            <td>{less(a.pf + a.misc)}</td>
            <td className="net">{money(p.net)}</td>
            <td>{money(a.annualCtc)}</td>
          </tr>
        </tbody>
      </table>

      <table className="slip-amounts">
        <thead>
          <tr><th>Earnings</th><th className="amt">Amount</th><th>Deductions</th><th className="amt">Amount</th></tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i}>
              <td>{earnings[i]?.[0] ?? ''}</td>
              <td className="amt">{earnings[i] ? (earnings[i][1] < 0 ? `− ${money(-earnings[i][1])}` : money(earnings[i][1])) : ''}</td>
              <td>{deductions[i]?.[0] ?? ''}</td>
              <td className="amt">{deductions[i] ? money(deductions[i][1]) : ''}</td>
            </tr>
          ))}
          <tr className="tot">
            <td>Total earnings</td><td className="amt">{money(a.totalEarnings)}</td>
            <td>Total deductions</td><td className="amt">{money(a.totalDeductions)}</td>
          </tr>
        </tbody>
      </table>

      <div className="slip-net">
        <div>
          <span>Net pay</span>
          <small>{rupeesInWords(p.net)}</small>
        </div>
        <b>{money(p.net)}</b>
      </div>

      <table className="slip-amounts slip-ctc">
        <thead>
          <tr><th>Cost to Company (CTC)</th><th className="amt">Per month</th><th className="amt">Per year</th></tr>
        </thead>
        <tbody>
          {ctcRows(a).map(([label, month, year]) => (
            <tr key={label}><td>{label}</td><td className="amt">{month == null ? '—' : money(month)}</td><td className="amt">{money(year)}</td></tr>
          ))}
          <tr className="tot"><td>Annual CTC</td><td className="amt" /><td className="amt">{money(a.annualCtc)}</td></tr>
        </tbody>
      </table>

      <div className="slip-notes">
        <p>Missed hours {hrs(p.missedHours)}{correction ? `, correction ${correction > 0 ? '+' : ''}${hrs(correction)}` : ''}
          {p.correctionNote ? ` (“${p.correctionNote}”)` : ''}.
          Net pay = gross − cut − PF − miscellaneous, plus overtime and bonus.</p>
        <p>CTC is yearly: 12 × (gross salary + employer EPF + gratuity) + variable pay &amp; indirect benefits. The
          employer’s EPF and gratuity are not paid out monthly; this month’s bonus is a payout, not part of CTC.</p>
        {a.capped && <p>The deductions are more than this month’s pay, so that part is paid as ₹0.00; overtime and bonus are paid in full.</p>}
        <p>Day rate = gross ÷ {lastDay} days = {money(p.dayRate)}; hour rate = day rate ÷ 8 = {money(p.hourRate)}.
          Sundays, holidays and approved leave are paid; overtime is paid at the day rate.</p>
      </div>

      <footer className="slip-foot">
        <span>This is a computer-generated payslip and does not need a signature.</span>
        <span>Generated on {generatedOn.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
      </footer>
    </article>
  );
}

/** The A4 document, hidden on screen and the only thing printed while it is mounted. */
export function PayslipPrint({ p, enrollNumber, employeeCode }) {
  return createPortal(<div className="print-root"><PayslipDocument p={p} enrollNumber={enrollNumber} employeeCode={employeeCode} /></div>, document.body);
}

/** Opens the print dialog ("Save as PDF"); the PDF is named after the month and the employee. */
export function printPayslip(p) {
  const title = document.title;
  document.title = `Payslip ${p.month} ${p.name}`.replace(/[\\/:*?"<>|]/g, '');
  const restore = () => { document.title = title; window.removeEventListener('afterprint', restore); };
  window.addEventListener('afterprint', restore);
  window.print();
}
