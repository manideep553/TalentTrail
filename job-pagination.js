(function (root) {
  const pageSize = 20;
  function pageModel(total, requested = 1, hasMore = false) {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(pages, requested));
    const edge = page <= 2 ? [1, 2, 3] : page >= pages - 1 ? [pages - 2, pages - 1, pages] : [];
    const numbers = [...new Set([1, page - 1, page, page + 1, pages, ...edge].filter(n => n >= 1 && n <= pages))].sort((a, b) => a - b);
    const items = [];
    for (const number of numbers) {
      if (items.length && number - items[items.length - 1] > 1) items.push("ellipsis");
      items.push(number);
    }
    if (hasMore) items.push("more");
    return { page, pages, items, start: (page - 1) * pageSize, end: Math.min(total, page * pageSize), previous: page > 1, next: page < pages || hasMore };
  }
  const api = { pageSize, pageModel };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.jobPagination = api;
})(typeof window !== "undefined" ? window : globalThis);
