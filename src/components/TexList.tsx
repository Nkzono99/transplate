import { Fragment, type ReactNode } from 'react';
import type { TexListBlock } from '../shared/tex-list';
import { TexTable } from './TexTable';

type Props = { blocks: TexListBlock[]; text(start: number, end: number): ReactNode; label(raw: string): ReactNode };

export function TexList({ blocks, text, label }: Props) {
  return <>{blocks.map((block, index) => {
    if (block.kind === 'text') return <Fragment key={index}>{text(block.start, block.end)}</Fragment>;
    if (block.kind === 'table') return <TexTable key={index} rows={block.rows} cell={cell => text(cell.start, cell.end)} />;
    if (block.kind === 'description') return <dl className="tex-list tex-description" key={index}>{block.items.map((item, i) =>
      <Fragment key={i}><dt>{item.label && label(item.label)}</dt><dd><TexList blocks={item.blocks} text={text} label={label} /></dd></Fragment>
    )}</dl>;
    const ordered = block.kind === 'enumerate';
    const List = ordered ? 'ol' : 'ul';
    let number = 0;
    return <List className="tex-list" key={index}>{block.items.map((item, i) =>
      <li key={i} value={ordered && item.label === undefined ? ++number : undefined} className={item.label === undefined ? undefined : 'tex-labelled-item'}>
        {item.label !== undefined ? <><span>{label(item.label)}</span><div><TexList blocks={item.blocks} text={text} label={label} /></div></>
          : <TexList blocks={item.blocks} text={text} label={label} />}
      </li>
    )}</List>;
  })}</>;
}
