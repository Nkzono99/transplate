import { useEffect, useRef, useState } from 'react';

export function useNearViewport<T extends Element>(margin = '600px') {
  const host = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => setNear(entries.some(entry => entry.isIntersecting)), { root: host.current?.closest('.document-scroll') ?? null, rootMargin: margin });
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, [margin]);
  return { host, near };
}
