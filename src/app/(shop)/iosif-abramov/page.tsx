import type { Metadata } from "next";
import Link from "next/link";
import { rub } from "@/lib/format";
import { sized } from "@/lib/img";
import { getIosifSettings, queueOffer } from "@/lib/iosif";
import { og } from "@/lib/seo";
import { COLLECTION_SLUG, getVitrina, vitrinaCues } from "@/lib/vitrina";
import { VitrinaView } from "../vitrina/[slug]/VitrinaView";
import { Motion, PhotoWall } from "./Motion";

export const dynamic = "force-dynamic";

const DESC =
  "Иосиф Абрамов — многократный чемпион мира по русскому бильярду. Очередь на авторские кии Данила Терзяна — набор раз в два месяца, и коллекция киёв Иосифа.";

export const metadata: Metadata = {
  title: "Иосиф Абрамов — кии чемпиона мира",
  description: DESC,
  alternates: { canonical: "/iosif-abramov" },
  openGraph: og({ url: "/iosif-abramov", title: "Иосиф Абрамов — кии чемпиона мира", description: DESC, images: [{ url: "/images/iosif-abramov.jpg", width: 1000, height: 1500, alt: "Иосиф Абрамов" }] }),
};

/** Факты — по открытым источникам (Википедия, новости федерации и Кубка Кремля); правятся здесь */
type Kind = "wc" | "kremlin" | "ru" | "life";
const KIND: Record<Kind, string> = { wc: "Чемпионат мира", kremlin: "Кубок Кремля", ru: "Чемпионат России", life: "Путь" };
const TIMELINE: { year: string; kind: Kind; title: string; text?: string }[] = [
  { year: "2001", kind: "life", title: "Родился в Ростове-на-Дону", text: "9 апреля. Бильярд — семейное дело: отец, Ашот Абрамов, сам известный бильярдист." },
  { year: "≈2011", kind: "life", title: "В 10 лет обыграл трёхкратного чемпиона мира", text: "Соперником был Каныбек Сагынбаев — о юном ростовчанине заговорили в бильярдном мире." },
  { year: "2017", kind: "wc", title: "Чемпион мира по комбинированной пирамиде", text: "Первый титул чемпиона мира — ещё подростком." },
  { year: "2017", kind: "wc", title: "Чемпион мира в командном зачёте по свободной пирамиде", text: "В паре с Семёном Зайцевым." },
  { year: "2017", kind: "ru", title: "Чемпион России по комбинированной пирамиде" },
  { year: "2019", kind: "wc", title: "Чемпион мира по комбинированной пирамиде" },
  { year: "2019", kind: "kremlin", title: "Победитель Кубка Кремля", text: "Финал против Андрея Клестова — 5:1." },
  { year: "2021", kind: "kremlin", title: "Победитель Кубка Кремля" },
  { year: "2024", kind: "wc", title: "Чемпион мира по свободной пирамиде", text: "Сургут: 100 сильнейших игроков из 23 стран, финал против Ызата Ратбекова — 7:6." },
  { year: "2024", kind: "kremlin", title: "Победитель Кубка Кремля", text: "Финал против Всеволода Аверьянова — сухие 6:0." },
  { year: "2025", kind: "wc", title: "Чемпион мира по свободной пирамиде", text: "Югра, финал против Артёма Ирышкова — 7:4." },
  { year: "2026", kind: "wc", title: "Чемпион мира по динамичной пирамиде", text: "Титул в третьей дисциплине пирамиды." },
  { year: "2026", kind: "kremlin", title: "Победитель Кубка Кремля", text: "Москва, «Москвич»: финал против Арсена Калыбек уулу — 6:1, приз 800 000 ₽." },
];

/** Крупные цифры: value — до чего «набегает» число */
const NUMBERS: { value: number; from?: number; suffix?: string; group?: boolean; label: string }[] = [
  { value: 6, label: "титулов чемпиона мира" },
  { value: 4, label: "Кубка Кремля" },
  { value: 3, label: "дисциплины пирамиды: комбинированная, свободная, динамичная" },
  { value: 2017, from: 2001, label: "первый титул чемпиона мира" },
];
const FINALS: { score: string; label: string }[] = [
  { score: "6:0", label: "финал Кубка Кремля 2024" },
  { score: "7:6", label: "финал чемпионата мира 2024" },
  { score: "6:1", label: "финал Кубка Кремля 2026" },
];

const STEPS = [
  { t: "Занимаете место", d: "Оплачиваете место в очереди на сайте — как обычный заказ." },
  { t: "Согласуем кий", d: "Свяжемся и обсудим длину, вес, турняк, шафт и запилы — под вашу руку и манеру игры." },
  { t: "Мастер делает кий", d: "Каждый кий Данил делает вручную, штучно. Срок назовём при согласовании." },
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
      <Motion />
      <section className="iosif-hero">
        <div className="container iosif-hero__in">
          <div className="iosif-hero__text">
            <div className="iosif-kicker iosif-rise" style={{ ["--d" as string]: "0ms" }}>
              <span aria-hidden="true">◆</span> Чемпион мира по русскому бильярду
            </div>
            <h1 className="iosif-hero__name">
              <span className="iosif-rise" style={{ ["--d" as string]: "80ms" }}>Иосиф</span>
              <br />
              <span className="iosif-rise" style={{ ["--d" as string]: "160ms" }}>Абрамов</span>
            </h1>
            <p className="iosif-hero__lead iosif-rise" style={{ ["--d" as string]: "260ms" }}>
              Заслуженный мастер спорта России, мастер спорта международного класса. Из Ростова-на-Дону — один из самых титулованных игроков в русский бильярд:
              чемпион мира в трёх дисциплинах пирамиды и четырёхкратный победитель Кубка Кремля.
            </p>
            <dl className="iosif-stats iosif-rise" style={{ ["--d" as string]: "360ms" }} data-reveal="">
              <div>
                <dt>титулов чемпиона мира</dt>
                <dd data-count="6">6</dd>
              </div>
              <div>
                <dt>Кубка Кремля</dt>
                <dd data-count="4">4</dd>
              </div>
              <div>
                <dt>дисциплины пирамиды</dt>
                <dd data-count="3">3</dd>
              </div>
            </dl>
            <div className="row iosif-rise" style={{ gap: 10, flexWrap: "wrap", ["--d" as string]: "460ms" }}>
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
            <div className="iosif-hero__frame" data-parallax="0.18">
              <img src="/images/iosif-abramov.jpg" alt="Иосиф Абрамов после победной партии" width={1000} height={1500} fetchPriority="high" />
            </div>
            <figcaption className="iosif-hero__badge">
              <b data-count="6" data-reveal="">
                6
              </b>
              <span>
                раз
                <br />
                чемпион мира
              </span>
            </figcaption>
          </figure>
        </div>
      </section>

      <div className="iosif-ticker" aria-hidden="true">
        <div className="iosif-ticker__run">
          {[0, 1].map((n) => (
            <span key={n}>
              {TIMELINE.filter((t) => t.kind === "wc" || t.kind === "kremlin").map((t, i) => (
                <span key={i}>
                  {t.kind === "wc" ? "Чемпион мира" : "Кубок Кремля"} {t.year} <i>◆</i>{" "}
                </span>
              ))}
            </span>
          ))}
        </div>
      </div>

      <section className="container iosif-sec" aria-labelledby="numbers">
        <h2 id="numbers" className="iosif-h2" data-reveal="">
          В цифрах
        </h2>
        <div className="iosif-numbers">
          {NUMBERS.map((n, i) => (
            <div key={n.label} className="iosif-num" data-reveal="" style={{ ["--d" as string]: `${i * 90}ms` }}>
              <b data-count={n.value} data-from={n.from ?? 0} data-group={n.group ? "1" : undefined}>
                {n.group ? n.value.toLocaleString("ru-RU") : n.value}
              </b>
              <span>{n.label}</span>
            </div>
          ))}
        </div>
        <div className="iosif-finals">
          {FINALS.map((f, i) => (
            <div key={f.label} className="iosif-final" data-reveal="" style={{ ["--d" as string]: `${i * 120}ms` }}>
              <b>{f.score}</b>
              <span>{f.label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="container iosif-sec iosif-story" aria-labelledby="story">
        <div className="iosif-story__text" data-reveal="">
          <h2 id="story" className="iosif-h2">
            Бильярд — семейное дело
          </h2>
          <p>
            Первым тренером Иосифа стал отец — Ашот Абрамов, известный бильярдист. Иосиф называет его своим наставником, психологом и лучшим другом: отец рядом и на
            тренировках, и на финалах.
          </p>
          <p>
            Талант заметили рано: в десять лет Иосиф обыграл трёхкратного чемпиона мира Каныбека Сагынбаева. Первый титул чемпиона мира пришёл ещё в подростковом
            возрасте, в 2017 году, — с тех пор он побеждал на чемпионатах мира в комбинированной, свободной и динамичной пирамиде.
          </p>
          <p>Параллельно с большим спортом Иосиф окончил Ростовский государственный экономический университет (РИНХ).</p>
        </div>
        <div className="iosif-quote" data-reveal="" style={{ ["--d" as string]: "150ms" }}>
          <span aria-hidden="true">◆</span>
          Наставник, психолог и лучший друг
          <cite>так Иосиф говорит об отце и первом тренере — Ашоте Абрамове</cite>
        </div>
      </section>

      <section className="container iosif-sec" aria-labelledby="titles">
        <h2 id="titles" className="iosif-h2" data-reveal="">
          Путь чемпиона
        </h2>
        <ol className="iosif-line">
          {TIMELINE.map((t, i) => (
            <li key={i} className={`iosif-line__item iosif-line__item--${t.kind}`} data-reveal="">
              <div className="iosif-line__year">{t.year}</div>
              <div className="iosif-line__body">
                <span className="iosif-line__kind">{KIND[t.kind]}</span>
                <b>{t.title}</b>
                {t.text && <span className="muted">{t.text}</span>}
              </div>
            </li>
          ))}
        </ol>
      </section>

      {settings.photos.length > 0 && (
        <section className="container iosif-sec" aria-labelledby="photos">
          <h2 id="photos" className="iosif-h2" data-reveal="">
            Фото
          </h2>
          <PhotoWall photos={settings.photos} />
        </section>
      )}

      <section id="terzyan" className="iosif-terzyan" aria-labelledby="terzyan-h">
        <div className="container iosif-terzyan__in">
          <div className="stack" style={{ gap: 14 }}>
            <div className="iosif-kicker">
              <span aria-hidden="true">◆</span> Набор раз в два месяца
            </div>
            <h2 id="terzyan-h" className="iosif-h2" style={{ margin: 0 }}>
              Очередь на кии Данила Терзяна
            </h2>
            <p className="muted" style={{ margin: 0 }}>
              Данил Терзян — мастер авторских киёв ручной работы. Его киями играют чемпионы мира, в том числе Иосиф. Каждый кий — штучная работа со своим номером
              из ценных пород дерева. Мастер делает немного киёв, поэтому заказы принимаем наборами: раз в два месяца открываем несколько мест в очереди.
            </p>
            <ol className="iosif-steps">
              {STEPS.map((s, i) => (
                <li key={s.t} data-reveal="" style={{ ["--d" as string]: `${i * 90}ms` }}>
                  <b>
                    {i + 1}. {s.t}
                  </b>
                  <span>{s.d}</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="iosif-queue" data-left={offer?.left ?? 0} data-reveal="">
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
