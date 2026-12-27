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
  // Only a complete line counts. An address within a line is no link, and a short title can be a
  // part of another word.
  const lines = body.split('\n').map((line) => line.trim());
  const unlessRepeated = (part: string): string => (lines.includes(part.trim()) ? '' : part.trim());
  return [unlessRepeated(title), body, unlessRepeated(url)]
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
