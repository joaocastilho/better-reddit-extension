const dateFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric"
});

const fullDateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short"
});

const relativeFormatter = new Intl.RelativeTimeFormat(undefined, {
  numeric: "auto",
  style: "narrow"
});

const RELATIVE_DIVISIONS = [
  { amount: 60, unit: "second" },
  { amount: 60, unit: "minute" },
  { amount: 24, unit: "hour" },
  { amount: 7, unit: "day" },
  { amount: 4.34524, unit: "week" },
  { amount: 12, unit: "month" },
  { amount: Number.POSITIVE_INFINITY, unit: "year" }
];

export function formatRelativeTime(createdUtcSeconds) {
  if (!Number.isFinite(createdUtcSeconds) || createdUtcSeconds <= 0) return "";
  let deltaSeconds = Math.round(createdUtcSeconds - Date.now() / 1000);
  if (Math.abs(deltaSeconds) < 45) return "just now";

  for (const division of RELATIVE_DIVISIONS) {
    if (Math.abs(deltaSeconds) < division.amount) {
      return relativeFormatter.format(Math.round(deltaSeconds), division.unit);
    }
    deltaSeconds /= division.amount;
  }
  return "";
}

export function formatPostDate(createdUtcSeconds) {
  if (!Number.isFinite(createdUtcSeconds) || createdUtcSeconds <= 0) {
    return { label: "", tooltip: "" };
  }
  const date = new Date(createdUtcSeconds * 1000);
  const abs = dateFormatter.format(date);
  const rel = formatRelativeTime(createdUtcSeconds);
  const label = rel ? `${abs} · ${rel}` : abs;
  const tooltip = fullDateTimeFormatter.format(date);
  return { label, tooltip };
}
