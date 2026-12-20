(() => {
  const scripts = [...document.querySelectorAll('script')].map((s) => s.getAttribute('src') || `inline:${(s.textContent || '').length}`)
  const links = [...document.querySelectorAll('link')].map((l) => l.getAttribute('href'))
  return {
    htmlLen: document.documentElement.outerHTML.length,
    headHtml: document.head.innerHTML.slice(0, 900),
    bodyHtml: document.body.innerHTML.slice(0, 900),
    scripts,
    links,
    rootChildren: [...document.body.children].map((c) => `${c.tagName}#${c.id}.${c.className}`),
    at: new Date().toISOString(),
  }
})()
