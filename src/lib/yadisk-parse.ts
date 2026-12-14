/**
 * Разбор названий фото и папок с Яндекс.Диска: какой у фото номер товара.
 *  «15.jpg», «15_2.jpg», «15 (3).jpg», «15-2.jpg» → номер 15;
 *  «15 Longoni Ego.jpg» → номер 15, название «Longoni Ego»;
 *  «Кий Longoni №15.jpg» → номер 15, название «Кий Longoni»;
 *  папка «15» или «15 Longoni Ego» — все фото внутри относятся к номеру 15.
 * Номер — первое слово названия, в нём обязательно есть цифра. Без номера фото пропускается.
 */

export interface KeyInfo {
  number: string; // как написано: «15», «К-15»
  name: string; // остаток названия — пригодится для нового товара
}

const EXT = /\.(jpe?g|png|webp|heic|heif)$/i;
export const isPhotoName = (n: string) => EXT.test(n);

/** Номер для сравнения: без регистра, «№» и лишних нулей впереди («015» = «15») */
export const normNumber = (n: string) =>
  n
    .trim()
    .replace(/^№\s*/, "")
    .toUpperCase()
    .replace(/(^|[^\d])0+(\d)/g, "$1$2");

/** Номер и название из имени папки или файла. isFile — убрать расширение и номер снимка в конце */
export function parseKey(raw: string, isFile: boolean): KeyInfo | null {
  let t = raw.normalize("NFC").trim();
  if (isFile) {
    t = t.replace(/\.[a-z0-9]{2,5}$/i, "");
    // Номер снимка в конце: «15 (2)», «15_2», «15 Longoni 3»; у чисто цифрового номера — и через дефис: «15-2»
    t = t.replace(/\s*\(\d{1,3}\)$/, "").replace(/([^\s№])[ _]+\d{1,3}$/, "$1");
    t = t.replace(/^(№?\s*\d+)-\d{1,3}$/, "$1");
  }
  // «Кий Longoni №15» — номер после «№» в любом месте названия
  const sign = t.match(/№\s*([\p{L}\d.\/-]*\d[\p{L}\d.\/-]*)/u);
  if (sign && sign.index! > 0) {
    const name = (t.slice(0, sign.index) + " " + t.slice(sign.index! + sign[0].length)).replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
    return { number: sign[1].replace(/[.,;:]+$/, ""), name: name.slice(0, 150) };
  }
  t = t.replace(/^№\s*/, "");
  const m = t.match(/^([^\s_]+)[\s_]*(.*)$/);
  if (!m) return null;
  const number = m[1].replace(/[.,;:]+$/, "");
  if (!/\d/.test(number) || number.length > 40 || !/^[\p{L}\d.\/-]+$/u.test(number)) return null;
  return { number, name: m[2].replace(/[_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150) };
}

/** Публичная ссылка Яндекс.Диска: disk.yandex.ru/d/…, disk.yandex.ru/i/…, yadi.sk/d/… */
export function cleanDiskLink(raw: string): string | null {
  const t = raw.trim();
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  if (!/^(disk\.yandex\.(ru|com|by|kz|uz|com\.tr)|yadi\.sk|disk\.360\.yandex\.ru)$/i.test(u.hostname)) return null;
  if (!/^\/(d|i|public)\//.test(u.pathname) && u.hostname !== "yadi.sk") return null;
  return `${u.origin}${u.pathname}`.replace(/\/+$/, "");
}
