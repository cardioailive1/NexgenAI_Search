// Puts server-made tags and content into the site's index.html. Shared by the API and the static build.
export function inject(template, { head = '', body = '', boot = null } = {}) {
  let t = template;
  if (head) t = t.replace(/<title>[\s\S]*?<\/title>\s*/, '').replace(/<meta name="description"[^>]*>\s*/, '').replace('</head>', `${head}\n</head>`);
  if (body) t = t.replace('<div id="root"></div>', `<div id="root">${body}</div>`);
  if (boot) t = t.replace('<script src="/config.js">', `<script type="application/json" id="boot">${JSON.stringify(boot).replace(/</g, '\\u003c')}</script><script src="/config.js">`);
  return t;
}
