import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProjectSkeleton, ProjectView } from '@/components/project/project-view';

export const metadata: Metadata = { title: 'Projeto' };

// Project data is user specific: fetched client-side with React Query (R2). Params are async
// in Next 16 and read at request time; useSearchParams (filters/tab) needs Suspense under
// cacheComponents, so both live inside this boundary.
export default function ProjectPage({ params }: PageProps<'/projects/[slug]'>) {
  return (
    <Suspense fallback={<ProjectSkeleton />}>
      <ProjectContent params={params} />
    </Suspense>
  );
}

async function ProjectContent({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <ProjectView slug={slug} />;
}
