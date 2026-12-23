import type { ReactNode } from "react";

type ReadingSection = {
  id: string;
  title: string;
  content: ReactNode;
};

// The section link and its destination use the same title and stable fragment.
export function ReadingPage({
  title,
  intro,
  sections,
  children,
}: {
  title: string;
  intro: ReactNode;
  sections: ReadingSection[];
  children?: ReactNode;
}) {
  return (
    <article className="public-reading">
      <header>
        <h1 className="public-title">{title}</h1>
        <div className="public-lead">{intro}</div>
      </header>
      <nav aria-label="On this page">
        <ul>
          {sections.map(({ id, title }) => (
            <li key={id}><a href={`#${id}`}>{title}</a></li>
          ))}
        </ul>
      </nav>
      <div className="public-reading-body">
        {sections.map(({ id, title, content }) => (
          <section key={id} aria-labelledby={id}>
            <h2 id={id} tabIndex={-1}>{title}</h2>
            {content}
          </section>
        ))}
        {children}
      </div>
    </article>
  );
}

export function TopicList({ topics }: { topics: { title: string; description: string }[] }) {
  return topics.map(({ title, description }) => (
    <div key={title}>
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  ));
}

export function PolicyList({ items }: { items: readonly string[] }) {
  return <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>;
}
