import { BarChart3 } from 'lucide-react';

interface RankvoraLogoProps {
  /** 'dark' renders for dark panels; 'light' for white backgrounds. */
  tone?: 'light' | 'dark';
}

/** The Rankvora AI lockup. */
export default function RankvoraLogo({ tone = 'light' }: RankvoraLogoProps) {
  const isDark = tone === 'dark';

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
      <span
        style={{
          display: 'flex',
          width: 36,
          height: 36,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 9,
          background: '#1a1a1a',
          color: '#ffffff',
        }}
      >
        <BarChart3 size={17} strokeWidth={2.5} aria-hidden="true" />
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <span
          style={{
            fontSize: 22,
            fontWeight: 800,
            lineHeight: 1,
            letterSpacing: '-0.02em',
            color: isDark ? '#ffffff' : '#1a1a1a',
          }}
        >
          Rankvora<span style={{ color: isDark ? '#9ab8e6' : '#3b63d6' }}> AI</span>
        </span>
        <span
          style={{
            marginTop: 2,
            fontSize: 7,
            fontWeight: 600,
            textTransform: 'uppercase',
            lineHeight: 1.2,
            letterSpacing: '0.3em',
            color: isDark ? 'rgba(255,255,255,0.45)' : '#616161',
          }}
        >
          Store performance
        </span>
      </span>
    </span>
  );
}
