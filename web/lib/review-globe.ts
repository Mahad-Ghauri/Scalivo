import type { GlobeTestimonial } from '@/components/ui/testimonial-globe';
import type { BusinessCard, FeaturedReview } from '@/lib/marketplace';

/**
 * Where each city sits on the globe. Matches the city list on the app's sign-up
 * screen; a review from a city missing here is left off the globe (it still
 * counts in the totals), so add a row when a new city goes live.
 */
const CITY_COORDINATES: Record<string, { lat: number; lng: number; country: string }> = {
  Multan: { lat: 30.16, lng: 71.52, country: 'PK' },
  Lahore: { lat: 31.55, lng: 74.34, country: 'PK' },
  Karachi: { lat: 24.86, lng: 67.01, country: 'PK' },
  Islamabad: { lat: 33.68, lng: 73.05, country: 'PK' },
  Rawalpindi: { lat: 33.6, lng: 73.04, country: 'PK' },
  Faisalabad: { lat: 31.42, lng: 73.08, country: 'PK' },
  Peshawar: { lat: 34.01, lng: 71.58, country: 'PK' },
  Quetta: { lat: 30.18, lng: 66.98, country: 'PK' },
  Hyderabad: { lat: 25.4, lng: 68.37, country: 'PK' },
  Gujranwala: { lat: 32.19, lng: 74.19, country: 'PK' },
  Sialkot: { lat: 32.49, lng: 74.53, country: 'PK' },
  Bahawalpur: { lat: 29.4, lng: 71.68, country: 'PK' },
};

/**
 * Degrees between neighbouring pins from one city. A face pin is ~14° wide on
 * the globe, so reviews from the same city are fanned out in a small spiral
 * around it rather than stacked into what looks like one pin. The card still
 * names the real city.
 */
const SPREAD = 8;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/* -------------------------------------------------------------------------- */
/*  TESTING ONLY                                                               */
/* -------------------------------------------------------------------------- */

/**
 * While the site is in testing, the globe gets placeholder reviews from other
 * cities, and every review gets a stock photo. **Set this to false before
 * launch**: the placeholders are made up, and a stranger's face under a real
 * customer's name is a misrepresentation. With it off, pins show initials.
 */
export const SHOW_PLACEHOLDER_REVIEWS = true;

const portrait = (gender: 'men' | 'women', n: number) => `https://randomuser.me/api/portraits/${gender}/${n}.jpg`;

/** Stock photos for the real reviews, keyed by first name so the face fits the name. */
const PHOTO_BY_FIRST_NAME: Record<string, string> = {
  Talha: portrait('men', 32),
  Imran: portrait('men', 45),
  Usman: portrait('men', 52),
  Saad: portrait('men', 22),
  Danish: portrait('men', 67),
  Ayesha: portrait('women', 44),
  Hira: portrait('women', 65),
  Fatima: portrait('women', 26),
};

/** Fallback when a name is not above; picked from the name so it never changes between renders. */
const SPARE_PHOTOS = [portrait('men', 11), portrait('women', 12), portrait('men', 76), portrait('women', 79)];

function photoFor(name: string) {
  const first = name.replace(/^Dr\.\s*/, '').split(/\s+/)[0] ?? '';
  if (PHOTO_BY_FIRST_NAME[first]) return PHOTO_BY_FIRST_NAME[first];
  const hash = [...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return SPARE_PHOTOS[hash % SPARE_PHOTOS.length] ?? null;
}

const PLACEHOLDER_REVIEWS: GlobeTestimonial[] = [
  {
    id: 'placeholder:karachi',
    quote: 'Booked a facial on WhatsApp at 11pm, got a reminder the next morning. Zero phone calls.',
    name: 'Mahnoor S.',
    role: 'Hydra facial',
    company: 'Luxe Skin Studio',
    city: 'Karachi',
    country: 'PK',
    lat: 24.86,
    lng: 67.01,
    image: portrait('women', 68),
    rating: 5,
  },
  {
    id: 'placeholder:islamabad',
    quote: 'The gym sent my slot and the trainer’s name. I walked in and they were ready for me.',
    name: 'Hamza K.',
    role: 'Personal training',
    company: 'Peak Fitness',
    city: 'Islamabad',
    country: 'PK',
    lat: 33.68,
    lng: 73.05,
    image: portrait('men', 85),
    rating: 5,
  },
  {
    id: 'placeholder:dubai',
    quote: 'Paid the deposit in the chat and my appointment was confirmed in seconds.',
    name: 'Sara M.',
    role: 'Teeth whitening',
    company: 'Smile Studio',
    city: 'Dubai',
    country: 'AE',
    lat: 25.2,
    lng: 55.27,
    image: portrait('women', 33),
    rating: 5,
  },
  {
    id: 'placeholder:riyadh',
    quote: 'I asked for the earliest slot and got one within the hour. Very smooth.',
    name: 'Faisal A.',
    role: 'Beard trim',
    company: 'Najd Barbers',
    city: 'Riyadh',
    country: 'SA',
    lat: 24.71,
    lng: 46.68,
    image: portrait('men', 41),
    rating: 4,
  },
  {
    id: 'placeholder:istanbul',
    quote: 'Rescheduled twice by just replying to the message. No app to download.',
    name: 'Elif Y.',
    role: 'Hair colour',
    company: 'Moda Salon',
    city: 'Istanbul',
    country: 'TR',
    lat: 41.01,
    lng: 28.98,
    image: portrait('women', 50),
    rating: 5,
  },
  {
    id: 'placeholder:london',
    quote: 'Prices and hours were on the page, so I knew exactly what I was booking.',
    name: 'Hannah L.',
    role: 'Gel manicure',
    company: 'North Nails',
    city: 'London',
    country: 'GB',
    lat: 51.51,
    lng: -0.13,
    image: portrait('women', 21),
    rating: 5,
  },
  {
    id: 'placeholder:lagos',
    quote: 'Everyone here lives on WhatsApp. Booking there just makes sense.',
    name: 'Chidi O.',
    role: 'Haircut',
    company: 'Fresh Cuts',
    city: 'Lagos',
    country: 'NG',
    lat: 6.52,
    lng: 3.38,
    image: portrait('men', 57),
    rating: 5,
  },
  {
    id: 'placeholder:jakarta',
    quote: 'Got a reminder the day before and a thank-you after. Felt properly looked after.',
    name: 'Putri W.',
    role: 'Massage',
    company: 'Tenang Spa',
    city: 'Jakarta',
    country: 'ID',
    lat: -6.2,
    lng: 106.85,
    image: portrait('women', 90),
    rating: 5,
  },
];

/* -------------------------------------------------------------------------- */

/**
 * Featured reviews as globe pins, each placed at its business's city, followed
 * by the placeholders while [SHOW_PLACEHOLDER_REVIEWS] is on.
 */
export function toGlobeTestimonials(reviews: FeaturedReview[], businesses: BusinessCard[]): GlobeTestimonial[] {
  const cityOf = new Map(businesses.map((business) => [business.slug, business.city]));
  const placed = new Map<string, number>();
  const items: GlobeTestimonial[] = [];

  for (const review of reviews) {
    const city = cityOf.get(review.businessSlug);
    const spot = city ? CITY_COORDINATES[city] : undefined;
    if (!city || !spot) continue;

    const k = placed.get(city) ?? 0;
    placed.set(city, k + 1);
    const distance = k === 0 ? 0 : SPREAD * Math.sqrt(k);
    const angle = k * GOLDEN_ANGLE;

    items.push({
      // Review ids are only unique within a business.
      id: `${review.businessSlug}:${review.id}`,
      quote: review.comment,
      name: review.authorName,
      ...(review.serviceName ? { role: review.serviceName } : {}),
      company: review.businessName,
      city,
      country: spot.country,
      lat: spot.lat + distance * Math.sin(angle),
      lng: spot.lng + (distance * Math.cos(angle)) / Math.cos((spot.lat * Math.PI) / 180),
      image: SHOW_PLACEHOLDER_REVIEWS ? photoFor(review.authorName) : null,
      rating: review.rating,
    });
  }

  if (!SHOW_PLACEHOLDER_REVIEWS) return items;

  // Alternate real and placeholder pins so autoplay travels around the globe.
  const mixed: GlobeTestimonial[] = [];
  for (let i = 0; i < Math.max(items.length, PLACEHOLDER_REVIEWS.length); i++) {
    const real = items[i];
    const placeholder = PLACEHOLDER_REVIEWS[i];
    if (real) mixed.push(real);
    if (placeholder) mixed.push(placeholder);
  }
  return mixed;
}
