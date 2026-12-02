// Small dependency-free SVG charts for the dashboard. Pure functions: they
// take plain numbers and return HTML strings, nothing here touches Firebase.
const NS = 'http://www.w3.org/2000/svg';
const inr = n => n >= 1e7 ? (n/1e7).toFixed(1)+'Cr' : n >= 1e5 ? (n/1e5).toFixed(1)+'L' : n >= 1e3 ? (n/1e3).toFixed(1)+'k' : String(Math.round(n));

// months: [{label, value}] — area + line chart, draws in with CSS.
export function areaChart(months) {
  const W = 520, H = 190, pl = 8, pr = 8, pt = 16, pb = 28;
  const max = Math.max(1, ...months.map(m => m.value));
  const step = (W - pl - pr) / Math.max(1, months.length - 1);
  const pts = months.map((m, i) => [pl + i * step, pt + (H - pt - pb) * (1 - m.value / max)]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const area = line + ` L${pts[pts.length-1][0].toFixed(1)} ${H-pb} L${pts[0][0].toFixed(1)} ${H-pb} Z`;
  const labels = months.map((m, i) => `<text x="${pts[i][0].toFixed(1)}" y="${H-8}" text-anchor="${i===0?'start':i===months.length-1?'end':'middle'}">${m.label}</text>`).join('');
  const dots = pts.map((p, i) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.5"><title>${months[i].label}: ₹${inr(months[i].value)}</title></circle>`).join('');
  return `<svg class="chart-area" viewBox="0 0 ${W} ${H}" role="img" aria-label="Won revenue, last ${months.length} months" xmlns="${NS}">
    <defs><linearGradient id="chg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b5bdb" stop-opacity=".28"/><stop offset="1" stop-color="#3b5bdb" stop-opacity="0"/></linearGradient></defs>
    <line x1="${pl}" x2="${W-pr}" y1="${H-pb}" y2="${H-pb}" class="ch-axis"/>
    <path d="${area}" fill="url(#chg)" class="ch-fill"/><path d="${line}" class="ch-line" pathLength="1"/>${dots}${labels}
  </svg>`;
}

// parts: [{label, value, color}] — donut with centre total.
export function donut(parts) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const R = 52, C = 2 * Math.PI * R;
  let off = 0;
  const arcs = total ? parts.filter(p => p.value > 0).map(p => {
    const len = p.value / total * C;
    const el = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${p.color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(C-len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 70 70)" class="ch-arc"><title>${p.label}: ${p.value}</title></circle>`;
    off += len; return el;
  }).join('') : `<circle r="${R}" cx="70" cy="70" fill="none" stroke="#e8ebf2" stroke-width="18"/>`;
  const legend = parts.map(p => `<div class="ch-leg"><i style="background:${p.color}"></i>${p.label}<b>${p.value}</b></div>`).join('');
  return `<div class="ch-donut"><svg viewBox="0 0 140 140" role="img" aria-label="Quotation outcomes">${arcs}<text x="70" y="68" text-anchor="middle" class="ch-big">${total}</text><text x="70" y="84" text-anchor="middle" class="ch-small">quotations</text></svg><div>${legend}</div></div>`;
}
