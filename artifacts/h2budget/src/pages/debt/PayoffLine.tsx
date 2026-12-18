// ⭐ STAGE 6 — THE PAYOFF LINE (balance left, month by month). THE ONLY FILE OF THE
// STAGE THAT TOUCHES THE CHART LIBRARY. It is loaded with `React.lazy` by
// `DebtPaidOffCard`, so recharts (`vendor-charts`) never rides on a landing or a
// preloaded chunk. Never import this file statically.
//
// One line, no legend, four small month labels (first, two between, last), a dot
// where we are today. Colours come from the chart tokens (light and dark).
import {
  AXIS_TICK,
  CHART,
  RcArea as Area,
  RcAreaChart as AreaChart,
  RcReferenceDot as ReferenceDot,
  RcResponsiveContainer as ResponsiveContainer,
  RcTooltip as Tooltip,
  RcXAxis as XAxis,
  RcYAxis as YAxis,
} from "@/lib/charts";
import { whole } from "@/ui";

/** "Jan 2028" → "Jan '28". */
const shortLabel = (m: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(m)
    ? new Date(`${m}T12:00:00Z`).toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }).replace(/ (\d{2})$/, " '$1")
    : m.replace(/ (\d{2})(\d{2})$/, " '$2");
/** A day key reads "Dec 10, 2027"; a month key stays as it is. */
const longLabel = (m: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(m)
    ? new Date(`${m}T12:00:00Z`).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    : m;

export default function PayoffLine({ data, height = 220 }: { data: Array<{ month: string; balance: number }>; height?: number | string }) {
  const n = data.length;
  const ticks = [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1]
    .filter((v, i, a) => a.indexOf(v) === i)
    .map((i) => data[i]!.month);
  const first = data[0]!;
  return (
    <div style={{ width: "100%", height }} role="img" aria-label="Balance left on all debts, over time">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
          <XAxis
            dataKey="month"
            ticks={ticks}
            interval={0}
            tickFormatter={shortLabel}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            padding={{ left: 22, right: 22 }}
          />
          <YAxis hide domain={[0, "dataMax"]} />
          <Tooltip
            formatter={(v: number) => [whole(v), "Left"]}
            labelFormatter={(l: string) => longLabel(l)}
            contentStyle={{ borderRadius: 10, border: "none", boxShadow: "0 4px 16px rgba(0,0,0,.12)" }}
          />
          <Area
            type="monotone"
            dataKey="balance"
            stroke={CHART.navy}
            strokeWidth={2}
            fill={CHART.mist}
            fillOpacity={0.18}
            isAnimationActive={false}
            dot={false}
          />
          <ReferenceDot x={first.month} y={first.balance} r={4} fill={CHART.orange} stroke="none" ifOverflow="extendDomain" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
