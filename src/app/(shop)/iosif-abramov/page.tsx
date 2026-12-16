import type { Metadata } from "next";
import Link from "next/link";
import { rub } from "@/lib/format";
import { sized } from "@/lib/img";
import { getIosifSettings, queueOffer } from "@/lib/iosif";
import { og } from "@/lib/seo";
import { COLLECTION_SLUG, getVitrina, vitrinaCues } from "@/lib/vitrina";
import { VitrinaView } from "../vitrina/[slug]/VitrinaView";

export const dynamic = "force-dynamic";

const DESC =
  "Иосиф Абрамов — многократный чемпион мира по русскому бильярду. Очередь на авторские кии Даниила Терзяна — набор раз в два месяца, и коллекция киёв Иосифа.";

export const metadata: Metadata = {
  title: "Иосиф Абрамов — кии чемпиона мира",
  description: DESC,
  alternates: { canonical: "/iosif-abramov" },
  openGraph: og({ url: "/iosif-abramov", title: "Иосиф Абрамов — кии чемпиона мира", description: DESC, images: [{ url: "/images/iosif-abramov.jpg", width: 1000, height: 1500, alt: "Иосиф Абрамов" }] }),
};

/** Титулы — по открытым источникам (Википедия, новости федерации); правятся здесь */
const TITLES: { year: string; text: string }[] = [
  { year: "2017", text: "Чемпион мира по комбинированной пирамиде" },
  { year: "2017", text: "Чемпион мира в командном зачёте по свободной пирамиде — в паре с Семёном Зайцевым" },
  { year: "2017", text: "Чемпион России по комбинированной пирамиде" },
  { year: "2019", text: "Чемпион мира по комбинированной пирамиде" },
  { year: "2024", text: "Чемпион мира по свободной пирамиде — Сургут, финал 7:6, в турнире 100 сильнейших игроков из 23 стран" },
  { year: "2025", text: "Чемпион мира по свободной пирамиде" },
  { year: "2026", text: "Чемпион мира по динамичной пирамиде" },
];

const STEPS = [
  { t: "Занимаете место", d: "Оплачиваете место в очереди на сайте — как обычный заказ." },
  { t: "Согласуем кий", d: "Свяжемся и обсудим длину, вес, турняк, шафт и запилы — под вашу руку и манеру игры." },
  { t: "Мастер делает кий", d: "Каждый кий Даниил делает вручную, штучно. Срок назовём при согласовании." },
  { t: "Получаете", d: "Доставка по всей России со страховкой или самовывоз в клубе." },
];

const fmtDate = (ymd: string) =>
  ymd ? new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Moscow" }).format(new Date(`${ymd}T12:00:00+03:00`)) : "";

export default async function IosifPage() {
  const settings = await getIosifSettings();
  const [offer, col] = await Promise.all([queueOffer(settings.queueProductId), getVitrina({ slug: COLLECTION_SLUG })]);
  const cues = col ? await vitrinaCues(col.id, "collection") : [];
  const next = fmtDate(settings.nextRoundAt);
  const total = Math.max(settings.slots, offer?.left ?? 0);

  return (
    <div className="iosif">
      <section className="iosif-hero">
        <div className="container iosif-hero__in">
          <div className="iosif-hero__text">
            <div className="iosif-kicker">
              <span aria-hidden="true">◆</span> Чемпион мира по русскому бильярду
            </div>
            <h1 className="iosif-hero__name">
              Иосиф
              <br />
              Абрамов
            </h1>
            <p className="iosif-hero__lead">
              Заслуженный мастер спорта России, мастер спорта международного класса. Бильярдист из Ростова-на-Дону — один из самых титулованных игроков в русский
              бильярд: чемпион мира в трёх дисциплинах пирамиды.
            </p>
            <dl className="iosif-stats">
              <div>
                <dt>титулов чемпиона мира</dt>
                <dd>6</dd>
              </div>
              <div>
                <dt>дисциплины пирамиды</dt>
                <dd>3</dd>
              </div>
              <div>
                <dt>первый титул чемпиона мира</dt>
                <dd>2017</dd>
              </div>
            </dl>
            <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
              <a className="btn btn--gold" href="#terzyan">
                Очередь на кий Терзяна
              </a>
              {cues.length > 0 && (
                <a className="btn btn--line" href="#collection">
                  Коллекция киёв
                </a>
              )}
            </div>
          </div>
          <figure className="iosif-hero__photo">
            <img src="/images/iosif-abramov.jpg" alt="Иосиф Абрамов после победной партии" width={1000} height={1500} fetchPriority="high" />
          </figure>
        </div>
      </section>

      <section className="container iosif-sec" aria-labelledby="titles">
        <h2 id="titles" className="iosif-h2">
          Титулы
        </h2>
        <ol className="iosif-titles">
          {TITLES.map((t, i) => (
            <li key={i}>
              <b>{t.year}</b>
              <span>{t.text}</span>
            </li>
          ))}
        </ol>
      </section>

      <section id="terzyan" className="iosif-terzyan" aria-labelledby="terzyan-h">
        <div className="container iosif-terzyan__in">
          <div className="stack" style={{ gap: 14 }}>
            <div className="iosif-kicker">
              <span aria-hidden="true">◆</span> Набор раз в два месяца
            </div>
            <h2 id="terzyan-h" className="iosif-h2" style={{ margin: 0 }}>
              Очередь на кии Даниила Терзяна
            </h2>
            <p className="muted" style={{ margin: 0 }}>
              Даниил Терзян — мастер авторских киёв ручной работы. Его киями играют чемпионы мира, в том числе Иосиф. Каждый кий — штучная работа со своим номером
              из ценных пород дерева. Мастер делает немного киёв, поэтому заказы принимаем наборами: раз в два месяца открываем несколько мест в очереди.
            </p>
            <ol className="iosif-steps">
              {STEPS.map((s, i) => (
                <li key={s.t}>
                  <b>
                    {i + 1}. {s.t}
                  </b>
                  <span>{s.d}</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="iosif-queue" data-left={offer?.left ?? 0}>
            {offer ? (
              <>
                {offer.photo && <img src={sized(offer.photo, 640)} alt="" className="iosif-queue__img" />}
                <div className="iosif-queue__name">{offer.name}</div>
                <div className="iosif-queue__price">{rub(offer.price)}</div>
                {offer.left > 0 ? (
                  <>
                    <div className="iosif-queue__left">
                      Осталось мест: <b>{offer.left}</b>
                      {total > 0 && settings.slots > 0 ? ` из ${total}` : ""}
                    </div>
                    {settings.slots > 0 && (
                      <div className="iosif-queue__bar" aria-hidden="true">
                        <span style={{ width: `${Math.round(((total - offer.left) / total) * 100)}%` }} />
                      </div>
                    )}
                    <Link className="btn btn--gold" href={`/product/${offer.slug}`}>
                      Занять место в очереди
                    </Link>
                  </>
                ) : (
                  <>
                    <div className="iosif-queue__left">Все места в этом наборе заняты</div>
                    {next && <div className="muted">Следующий набор — {next}</div>}
                    <Link className="btn btn--line" href={`/product/${offer.slug}`}>
                      Сообщить, когда откроется набор
                    </Link>
                  </>
                )}
                {offer.left > 0 && next && <div className="muted small">Следующий набор — {next}</div>}
              </>
            ) : (
              <>
                <div className="iosif-queue__name">Набор скоро откроется</div>
                {next ? <div className="muted">Следующий набор — {next}</div> : <div className="muted">Дату следующего набора объявим здесь.</div>}
                <Link className="btn btn--line" href="/#support">
                  Задать вопрос
                </Link>
              </>
            )}
          </div>
        </div>
      </section>

      {cues.length > 0 && (
        <section id="collection" className="container iosif-sec" aria-labelledby="collection-h">
          <h2 id="collection-h" className="iosif-h2">
            Коллекция киёв Иосифа
          </h2>
          <p className="muted" style={{ margin: "0 0 20px", maxWidth: 720 }}>
            Кии, которыми играет и которые собирает Иосиф. Часть из них можно купить, личные — просто посмотреть: фото, характеристики и история каждого.
          </p>
          <VitrinaView cues={cues} stockNote="Нет в наличии — спросите в поддержке" />
        </section>
      )}
    </div>
  );
}
