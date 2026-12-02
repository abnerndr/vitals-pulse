import { Suspense } from 'react';
import { ProjectPlaceholder } from './project-placeholder';

// Placeholder: T12 builds the real project dashboard. Params are async in Next 16 and
// read at request time, so they are resolved inside Suspense (cacheComponents).
export default function ProjectPage({ params }: PageProps<'/projects/[slug]'>) {
  return (
    <Suspense fallback={null}>
      <ProjectContent params={params} />
    </Suspense>
  );
}

async function ProjectContent({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <ProjectPlaceholder slug={slug} />;
}
