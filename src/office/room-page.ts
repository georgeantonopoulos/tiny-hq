// A prop's page: a small game or toy a room keeps in its own folder. A prop in a room's look
// may name one .html file in the room's own folder ("opens"); Tiny HQ serves that one file at its
// own address in a sandbox (`/room-page`, a signed link), never as a page of its own, so Tiny HQ's
// script rule doesn't reach it and it can't reach Tiny HQ. Only a file a room's look names,
// only inside that room's folder (links followed, then checked), a plain file under 1 MB.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { validOpens, type Flair } from '../../web/app/flair-kit.ts';

export const MAX_ROOM_PAGE = 1024 * 1024;

/** What a sealed prop page may do: its own inline scripts, styles and pictures, nothing from anywhere else. */
export const ROOM_PAGE_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

export function roomPage(looks: Record<string, Flair>, room: string, n: number): { name: string; html: string } | undefined {
  const prop = Number.isInteger(n) && n >= 0 ? looks[room]?.props?.[n] : undefined;
  if (!prop?.opens || !validOpens(prop.opens)) return undefined;
  try {
    const root = realpathSync(room);
    const file = realpathSync(join(root, prop.opens));
    if (!file.startsWith(root + sep)) return undefined;
    const st = lstatSync(file);
    if (!st.isFile() || st.size > MAX_ROOM_PAGE) return undefined;
    return { name: prop.name, html: readFileSync(file, 'utf8') };
  } catch {
    return undefined;
  }
}

// ---- A signed link, so the frame can load the page without Tiny HQ's key ----

const LINK_MS = 12 * 3_600_000;
const sign = (secret: string, room: string, n: number, exp: number) => createHmac('sha256', secret).update(`roomPage:${room}:${n}:${exp}`).digest('hex').slice(0, 32);

export function roomPageLink(secret: string, room: string, n: number, now = Date.now()): string {
  const e = now + LINK_MS;
  return `/room-page?room=${encodeURIComponent(room)}&n=${n}&e=${e}&k=${sign(secret, room, n, e)}`;
}

export function roomPageLinkValid(secret: string, room: string, n: number, e: string | null, k: string | null, now = Date.now()): boolean {
  const exp = Number(e);
  if (!room || !Number.isInteger(n) || !Number.isFinite(exp) || exp < now || exp > now + LINK_MS || !k || !/^[0-9a-f]{32}$/.test(k)) return false;
  return timingSafeEqual(Buffer.from(k), Buffer.from(sign(secret, room, n, exp)));
}

/**
 * The page with a stand-in for localStorage put first, so its own scripts find it already there. A
 * sealed page has no storage of its own: Tiny HQ passes what the page saved last time in the link's
 * #fragment (never sent to the server) and keeps each change the page posts out (web/app/room-page.ts).
 */
export function withStorage(html: string): string {
  const shim = `<script>(function(){var d={};try{var h=decodeURIComponent(location.hash.slice(1));var v=h?JSON.parse(h):{};if(v&&typeof v==='object'&&!Array.isArray(v))for(var x in v)if(typeof v[x]==='string')d[x]=v[x]}catch(e){}
function send(){try{parent.postMessage({roomPageSave:d},'*')}catch(e){}}
var s={getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[String(k)]=String(v);send()},
removeItem:function(k){delete d[String(k)];send()},clear:function(){d={};send()},key:function(i){return Object.keys(d)[i]||null}};
Object.defineProperty(s,'length',{configurable:true,get:function(){return Object.keys(d).length}});
var p=new Proxy(s,{get:function(t,k){if(k in t)return t[k];return typeof k==='string'?t.getItem(k)===null?undefined:t.getItem(k):undefined},
set:function(t,k,v){if(k in t)return false;t.setItem(k,v);return true},deleteProperty:function(t,k){t.removeItem(k);return true},
has:function(t,k){return k in t||Object.prototype.hasOwnProperty.call(d,k)},ownKeys:function(){return Object.keys(d)},
getOwnPropertyDescriptor:function(t,k){return Object.prototype.hasOwnProperty.call(d,k)?{value:d[k],enumerable:true,configurable:true,writable:true}:undefined}});
try{Object.defineProperty(window,'localStorage',{value:p,configurable:true})}catch(e){}})();</script>`;
  const head = /<head(?=[\s/>])[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + shim + html.slice(head.index + head[0].length);
  const doc = /<!doctype[^>]*>/i.exec(html);
  return doc ? html.slice(0, doc.index + doc[0].length) + shim + html.slice(doc.index + doc[0].length) : shim + html;
}
