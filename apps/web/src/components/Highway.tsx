import type { CSSProperties } from 'react';

interface Truck {
  word: string;
  plate: string;
  /** Across the road, as a share of its width: the middle of a lane. */
  lane: number;
  /** Along the road from the near end, in road pixels. */
  ahead: number;
  body: string;
  dark: string;
  side: string;
  ink: string;
  drift: string;
  travel: string;
}

/** One truck per lane, each carrying one of the jobs Viking does. Nearest first reads left to right. */
const TRUCKS: Truck[] = [
  { word: 'TRIPS', plate: 'OD 02 VK 0001', lane: 15.5, ahead: 250, body: '#1e5b3f', dark: '#164630', side: '#1a5038', ink: '#ffffff', drift: '11s', travel: '-210px' },
  { word: 'TRACKING', plate: 'OD 05 VK 0002', lane: 38.5, ahead: 760, body: '#2c5e9e', dark: '#234b80', side: '#27548e', ink: '#ffffff', drift: '8s', travel: '-140px' },
  { word: 'BILLING', plate: 'OD 15 VK 0003', lane: 61.5, ahead: 420, body: '#e3a21a', dark: '#b9830f', side: '#cf9216', ink: '#1c2533', drift: '13s', travel: '-260px' },
  { word: 'FLEET', plate: 'OD 19 VK 0004', lane: 84.5, ahead: 1120, body: '#f5f6f4', dark: '#cfd3cc', side: '#e2e5df', ink: '#1c2533', drift: '9.5s', travel: '-170px' },
];

/**
 * The landing page's picture: a four-lane highway at first light, seen from behind and above
 * the traffic. Decorative, so it is hidden from screen readers; the page says the same in words.
 */
export function Highway({ fill = false }: { fill?: boolean }) {
  return (
    <div className={fill ? 'hw-scene hw-fill' : 'hw-scene'} aria-hidden>
      <div className="hw-road">
        <div className="hw-dashes" />
        {TRUCKS.map((t) => (
          <div
            key={t.word}
            className="hw-truck"
            style={{ left: `${t.lane}%`, bottom: `${t.ahead}px`, '--body': t.body, '--body-dark': t.dark, '--body-side': t.side, '--ink-on-body': t.ink, '--drift': t.drift, '--travel': t.travel } as CSSProperties}
          >
            <div className="hw-face hw-shadow" />
            <div className="hw-face hw-cab-rear" />
            <div className="hw-face hw-cab-roof" />
            <div className="hw-face hw-side hw-side-l" />
            <div className="hw-face hw-side hw-side-r" />
            <div className="hw-face hw-rear">
              <b>{t.word}</b>
              <div className="hw-lamps">
                <i />
                <i />
              </div>
              <span className="hw-plate">{t.plate}</span>
            </div>
            <div className="hw-face hw-roof">
              <span>{t.word}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="hw-haze" />
    </div>
  );
}
