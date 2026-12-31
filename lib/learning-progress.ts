export function lessonPercent(completed: number, total: number) {
  if (total <= 0 || completed <= 0) return 0;
  if (completed >= total) return 100;
  return Math.min(99, Math.max(1, Math.round((100 * completed) / total)));
}

export function nextActiveCourse<
  T extends { accessActive: boolean; progress: number; totalLessons: number },
>(courses: T[]) {
  const active = courses.filter((c) => c.accessActive && c.totalLessons > 0 && c.progress < 100);
  return active.find((c) => c.progress > 0) ?? active[0] ?? null;
}
