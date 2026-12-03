function nonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

export function createResourceSnapshot({
  totalMemory,
  freeMemory,
  pid = process.pid,
  uptimeSeconds = process.uptime(),
  processMemory = process.memoryUsage(),
  activeRenders = []
} = {}) {
  const totalBytes = nonNegative(totalMemory);
  const freeBytes = Math.min(totalBytes, nonNegative(freeMemory));
  const jobs = Array.isArray(activeRenders) ? activeRenders.map(job => ({
    projectId: String(job?.projectId || ''),
    title: String(job?.title || ''),
    progress: nonNegative(job?.progress),
    message: String(job?.message || '')
  })) : [];

  return {
    systemMemory: {
      totalBytes,
      freeBytes,
      usedBytes: Math.max(0, totalBytes - freeBytes)
    },
    codepall: {
      pid: nonNegative(pid),
      uptimeSeconds: nonNegative(uptimeSeconds),
      rssBytes: nonNegative(processMemory?.rss),
      heapUsedBytes: nonNegative(processMemory?.heapUsed),
      heapTotalBytes: nonNegative(processMemory?.heapTotal)
    },
    activeRenders: jobs
  };
}
