import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { TakedownForm } from '@/components/takedown-form';
import { Badge, Card, Empty, PageHeader } from '@/components/ui';
import { ApiError, adminApi } from '@/lib/api';
import { date } from '@/lib/format';
import { imageListSchema } from '@/lib/schemas';

export const metadata: Metadata = { title: 'Images' };

const KIND_LABEL = { logo: 'Logo', cover: 'Cover', service: 'Service', staff: 'Staff photo', gallery: 'Gallery' } as const;

async function load(id: string) {
  try {
    return await adminApi(`/admin/businesses/${encodeURIComponent(id)}/images`, imageListSchema);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    if (error instanceof ApiError && error.status === 503) return null;
    throw error;
  }
}

export default async function ImagesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await load(id);

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href={`/businesses/${id}`} className="text-teal hover:underline">
          ← Business
        </Link>
      </p>
      <PageHeader
        title="Images"
        description="Take down a photo that is offensive, belongs to someone else, or shows a person without consent. Its files are deleted; the owner can upload a replacement."
      />
      {data === null ? (
        <Card>
          <Empty>Image storage is not configured on the API.</Empty>
        </Card>
      ) : data.images.length === 0 ? (
        <Card>
          <Empty>This business has no images.</Empty>
        </Card>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {data.images.map((image) => (
            <Card key={image.imageId}>
              {/* Plain img: these come from the bucket and need no Next optimisation. */}
              <img
                src={image.url}
                alt={`${KIND_LABEL[image.kind]}${image.targetName ? `: ${image.targetName}` : ''}`}
                loading="lazy"
                className="mb-3 aspect-[4/3] w-full rounded-lg bg-stone-100 object-contain"
              />
              <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                <Badge>{KIND_LABEL[image.kind]}</Badge>
                {image.targetName && <span>{image.targetName}</span>}
                <span className="text-slate">
                  {date(image.createdAt)} · {Math.round(image.bytes / 1024)} KB
                </span>
              </p>
              <TakedownForm businessId={id} imageId={image.imageId} />
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
