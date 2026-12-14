import { ImageResponse } from 'next/og';
import { BRAND } from '@/lib/brand';

export const alt = `${BRAND.name} — ${BRAND.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#F5F2EB',
          color: '#111111',
          padding: '56px 64px',
          border: '14px solid #111111',
          fontFamily: 'sans-serif',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '16px',
          }}
        >
          <div
            style={{
              backgroundColor: '#FF5500',
              color: '#111111',
              border: '4px solid #111111',
              padding: '10px 22px',
              fontSize: '24px',
              fontWeight: 900,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
            }}
          >
            100% Local • Zero Uploads • Offline PWA
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div
            style={{
              fontSize: '88px',
              fontWeight: 900,
              lineHeight: 1.02,
              letterSpacing: '-0.03em',
            }}
          >
            {BRAND.name}
          </div>
          <div
            style={{
              fontSize: '34px',
              fontWeight: 700,
              color: '#333333',
              maxWidth: '940px',
              lineHeight: 1.3,
            }}
          >
            Convert PDF, Word, Excel, PowerPoint, PDF/A, HTML, Images & Media privately in your browser.
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            gap: '16px',
            fontSize: '22px',
            fontWeight: 800,
          }}
        >
          {['PDF ↔ Office', 'Batch Convert', 'PDF/A', 'Compress & Merge', 'AI Cutout'].map(
            (badge) => (
              <div
                key={badge}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '4px solid #111111',
                  padding: '10px 18px',
                }}
              >
                {badge}
              </div>
            ),
          )}
        </div>
      </div>
    ),
    { ...size },
  );
}
