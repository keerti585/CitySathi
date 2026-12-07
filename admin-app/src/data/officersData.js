const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatJoinDate(date = new Date()) {
  return `${String(date.getDate()).padStart(2, "0")} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function getNextOfficerId(officers) {
  const highest = officers.reduce((max, officer) => {
    const number = Number(officer.id.replace("OFF-", ""));
    return Number.isFinite(number) && number > max ? number : max;
  }, 1000);
  return `OFF-${highest + 1}`;
}
