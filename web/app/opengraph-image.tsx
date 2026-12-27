import { ImageResponse } from 'next/og';

/**
 * The card that appears when a Scalivo link is shared — milestone 4.3.
 *
 * The root layout already declares `twitter: { card: 'summary_large_image' }`,
 * which without an image produces a blank grey rectangle: worse than declaring
 * nothing, because the platform reserves the space for it. This fills it.
 *
 * It is the FALLBACK. A business profile sets its own `openGraph.images` from
 * the cover photo when it has one, and that wins — a shared link to a salon
 * should show the salon, not our logo. This covers the home page, search, and
 * any business that has not uploaded a cover yet.
 *
 * Drawn here rather than shipped as a PNG so it stays in step with the brand
 * tokens, and so there is no binary in the repo that nobody can edit.
 */
export const alt = 'Scalivo: book salons, clinics, gyms and studios';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background: '#6950f3',
          padding: 72,
          // Satori has no default font stack and no cascade — every style is
          // explicit, and anything inherited from a stylesheet is simply absent.
          fontFamily: 'sans-serif',
          color: '#ffffff',
        }}
      >
        {/* Inline rather than an <img>: Satori cannot fetch /brand/scalivo-logo.svg
            while rendering, so the same drawing is repeated here, in white. */}
        <svg width="294" height="72" viewBox="0 0 1566.7 384">
          <path fill="#ffffff" d="M168 0L330 0C330 104.9 222.9 92 171.6 184L0 184L0 168C0 75.2 75.2 0 168 0Z" />
          <path fill="#E7B74D" d="M162 384L0 384C0 279.1 107.1 292 158.4 200L330 200L330 216C330 308.8 254.8 384 162 384Z" />
          <path fill="#ffffff" d="M491.6 336.6Q477 335.5 463.4 330.5Q449.9 325.6 439.4 317Q428.9 308.3 423.2 296.3L464.5 278.6Q466.6 282 471.2 285.8Q475.8 289.7 482.3 292.4Q488.8 295.2 496.9 295.2Q503.5 295.2 509.4 293.5Q515.4 291.8 519.1 288Q522.9 284.3 522.9 278.4Q522.9 271.8 518.3 268.3Q513.7 264.8 507 263Q500.3 261.2 494.1 259.8Q476.5 256.5 461.2 248.8Q445.9 241.2 436.4 228.9Q426.9 216.7 426.9 199.7Q426.9 180.9 436.8 167.1Q446.8 153.4 462.8 146Q478.8 138.5 497.2 138.5Q519.5 138.5 538.2 147.8Q557 157.1 568.2 173.9L529.5 196.9Q527 192.8 522.7 189.2Q518.4 185.6 512.9 183.2Q507.4 180.7 501.3 180.3Q493.3 179.8 486.9 181.5Q480.4 183.2 476.6 187.3Q472.7 191.4 472.7 198.4Q472.7 205.1 478.2 208.3Q483.7 211.4 491.3 213.1Q498.9 214.8 505.4 216.8Q521.8 222.2 536.3 230.2Q550.8 238.3 559.7 250Q568.5 261.6 568.1 277.7Q568.1 296.1 557.1 309.9Q546.1 323.8 528.6 331Q511.1 338.2 491.6 336.6ZM709.1 275L753.1 298.9Q740.2 316.6 720.6 327.3Q701 338.1 677.9 338.1Q651.9 338.1 630.5 324.7Q609.1 311.3 596.4 288.8Q583.7 266.4 583.7 239.1Q583.7 218.4 591.1 200.4Q598.4 182.4 611.3 168.8Q624.2 155.1 641.3 147.4Q658.5 139.7 677.9 139.7Q701 139.7 720.6 150.4Q740.2 161.1 753.1 179.2L709.1 203Q702.9 196 694.7 192.3Q686.5 188.6 677.9 188.6Q665.1 188.6 654.9 195.7Q644.6 202.7 638.7 214.2Q632.7 225.7 632.7 239.1Q632.7 252.3 638.7 263.7Q644.7 275.2 654.9 282.1Q665.1 289.1 677.9 289.1Q686.8 289.1 694.9 285.3Q703 281.4 709.1 275ZM919 144.9L967.9 144.9L967.9 333.2L918.9 333.2L916.6 311.7Q909.1 323.5 897 330.8Q884.9 338.1 868.5 338.1Q847.5 338.1 829.3 330.2Q811 322.3 797.1 308.3Q783.2 294.4 775.4 276.1Q767.6 257.8 767.6 236.8Q767.6 216.7 775.1 199.1Q782.5 181.5 795.8 168.1Q809.1 154.8 826.6 147.2Q844.1 139.7 864.2 139.7Q882.2 139.7 896.5 147.5Q910.9 155.3 921.2 167.3ZM867.3 291Q881.1 291 891.9 284Q902.7 277 908.9 265.2Q915.1 253.4 915.1 239.1Q915.1 224.6 908.9 212.8Q902.7 201 891.8 194Q881 187.1 867.3 187.1Q853.5 187.1 842.3 194.1Q831 201 824.5 212.9Q817.9 224.7 817.9 239.1Q817.9 253.5 824.6 265.3Q831.3 277.1 842.6 284Q853.8 291 867.3 291ZM1004.3 333.2L1004.3 50.8L1053.2 50.8L1053.2 333.2L1004.3 333.2ZM1096.5 144.9L1145.4 144.9L1145.4 333.2L1096.5 333.2L1096.5 144.9ZM1302.9 333.2L1239.8 333.2L1171.2 144.8L1223.4 144.8L1271.4 276.9L1319.3 144.8L1371.5 144.8ZM1472.6 338.1Q1446.6 338.1 1425.2 324.7Q1403.9 311.3 1391.2 288.8Q1378.5 266.4 1378.5 239.1Q1378.5 218.4 1385.8 200.4Q1393.1 182.4 1406 168.8Q1418.9 155.1 1436.1 147.4Q1453.2 139.7 1472.6 139.7Q1498.6 139.7 1519.9 153Q1541.3 166.4 1554 189Q1566.7 211.6 1566.7 239.1Q1566.7 259.6 1559.4 277.5Q1552 295.3 1539.1 309Q1526.2 322.6 1509.2 330.4Q1492.2 338.1 1472.6 338.1ZM1472.6 289.1Q1485.4 289.1 1495.7 282.2Q1506 275.4 1511.8 263.9Q1517.8 252.5 1517.8 239.1Q1517.8 225.2 1511.6 213.7Q1505.5 202.2 1495.2 195.4Q1485 188.6 1472.6 188.6Q1459.9 188.6 1449.6 195.6Q1439.4 202.5 1433.4 214Q1427.4 225.5 1427.4 239.1Q1427.4 253.2 1433.6 264.5Q1439.8 275.8 1450.1 282.5Q1460.3 289.1 1472.6 289.1Z" />
          <circle fill="#ffffff" cx="1121" cy="97.1" r="25.1" />
        </svg>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ display: 'flex', fontSize: 76, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2.5 }}>
            Book local selfcare services
          </div>
          <div style={{ display: 'flex', fontSize: 32, opacity: 0.85 }}>
            Salons, clinics, gyms and studios, booked over WhatsApp.
          </div>
        </div>
      </div>
    ),
    size,
  );
}
