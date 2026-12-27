// Takes what the phone shares (SPEC.md, R-046). It keeps the share in the browser, and the page
// then shows it in the form of a new item. Each other request goes to the server without it.
import { addShare } from '../shares.ts';

declare const self: ServiceWorkerGlobalScope;

/**
 * The shared texts, each on lines of its own. Chrome puts the address of a page at the end of the
 * text, and only a line that is an address becomes a link.
 */
function join(title: string, text: string, url: string): string {
  const body = text.trim().replace(/\s+(https?:\/\/\S+)$/i, '\n$1');
  // The address within a line is no link, so it does not count.
  const isRepeated = body.split('\n').some((line) => line.trim() === url.trim());
  return [body.includes(title.trim()) ? '' : title.trim(), body, isRepeated ? '' : url.trim()]
    .filter((part) => part !== '')
    .join('\n');
}

async function keep(request: Request): Promise<Response> {
  try {
    const form = await request.formData();
    const text = (name: string): string => {
      const value = form.get(name);
      return typeof value === 'string' ? value : '';
    };
    const files = form.getAll('files').filter((file) => typeof file !== 'string');
    await addShare(join(text('title'), text('text'), text('url')), files);
    return Response.redirect('/dump', 303);
  } catch {
    return Response.redirect('/dump?not-shared', 303);
  }
}

// A new version must not wait until the app is closed.
self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { method, url } = event.request;
  if (method === 'POST' && new URL(url).pathname === '/share') {
    event.respondWith(keep(event.request));
  }
});
