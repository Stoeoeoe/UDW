import { useEffect, useRef, useState } from 'react';
import { Box, Icon, Image, type BoxProps } from '@chakra-ui/react';
import type { IconType } from 'react-icons';

/** Pictures of small art are enlarged in whole steps, at most this many times. */
const MAX_ENLARGEMENT = 3;

/**
 * A picture loaded once it scrolls into view, fitted into its box; `icon` stands in without one. While a new `load`
 * runs, the previous picture stays, or at first the `initial` one. Pass a stable `load`, as a new one loads again.
 */
export function LazyThumbnail({ load, initial, icon, ...box }: {
  load: (signal: AbortSignal) => Promise<string | undefined>;
  initial?: string;
  icon: IconType;
} & Omit<BoxProps, 'children' | 'onLoad'>) {
  const host = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<{ load?: typeof load; src?: string }>({ src: initial });
  const [fit, setFit] = useState<{ width: number; height: number; enlarged: boolean }>();
  const loaded = image.load === load;
  useEffect(() => {
    if (loaded) return;
    let request: AbortController | undefined;
    const start = () => {
      if (request) return;
      const pending = new AbortController();
      request = pending;
      load(pending.signal)
        // The resource's own editor shows what is wrong with it. One missing picture leaves the rest browsable.
        .catch(() => undefined)
        .then((src) => {
          if (!pending.signal.aborted) setImage({ load, src });
        });
    };
    const cancel = () => {
      request?.abort();
      request = undefined;
    };
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) start();
      else cancel();
    });
    if (observer) observer.observe(host.current!);
    else start();
    return () => {
      observer?.disconnect();
      cancel();
    };
  }, [load, loaded]);

  return <Box ref={host} position="relative" flexShrink={0} bg="whiteAlpha.200" borderRadius="sm"
    display="grid" placeItems="center" overflow="hidden" {...box}>
    {image.src ? <Image src={image.src} alt="" position="absolute" inset={0} m="auto"
      w={fit ? `${fit.width}px` : undefined} h={fit ? `${fit.height}px` : undefined} maxW="none"
      style={{ imageRendering: fit?.enlarged ? 'pixelated' : 'auto', visibility: fit ? undefined : 'hidden' }}
      onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
        const { clientWidth, clientHeight } = host.current!;
        const room = Math.min(clientWidth / naturalWidth, clientHeight / naturalHeight);
        const scale = room < 1 ? room : Math.min(MAX_ENLARGEMENT, Math.floor(room));
        setFit({ width: naturalWidth * scale, height: naturalHeight * scale, enlarged: scale >= 1 });
      }} />
      : <Icon as={icon} boxSize="min(20px, 60%)" color="editorMutedText" aria-hidden />}
  </Box>;
}
