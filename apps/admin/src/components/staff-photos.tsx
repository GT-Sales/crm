'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Avatar, AvatarFallback, AvatarImage, cn } from '@gt-sales/ui';

import { listStaffPhotos } from '../lib/api';
import { initials } from '../lib/people';
import { useStaffSession } from './staff-session-provider';

interface StaffPhotos {
  /** Photos by actor id. */
  photos: ReadonlyMap<string, string>;
  own?: string;
  reload(): void;
}

const StaffPhotosContext = createContext<StaffPhotos>({ photos: new Map(), reload: () => {} });

/**
 * The photos of everyone on the signed-in person's sites, read once beside the
 * page. Until they arrive, or if they cannot be read, people show as initials.
 */
export function StaffPhotosProvider({ children }: { children: ReactNode }) {
  const { status, accessToken } = useStaffSession();
  const [loaded, setLoaded] = useState<Omit<StaffPhotos, 'reload'>>({ photos: new Map() });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((current) => current + 1), []);

  useEffect(() => {
    if (status === 'signed_out') setLoaded({ photos: new Map() });
    if (status !== 'signed_in' || !accessToken) return;
    let current = true;
    listStaffPhotos(accessToken).then(
      ({ photos }) => {
        if (!current) return;
        const own = photos.find((entry) => entry.isSelf)?.photo;
        setLoaded({
          photos: new Map(photos.map((entry) => [entry.actorId, entry.photo])),
          ...(own ? { own } : {}),
        });
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [accessToken, status, version]);

  const value = useMemo(() => ({ ...loaded, reload }), [loaded, reload]);
  return <StaffPhotosContext.Provider value={value}>{children}</StaffPhotosContext.Provider>;
}

export function useStaffPhotos(): StaffPhotos {
  return useContext(StaffPhotosContext);
}

/** A colleague's photo, or their initials. Decorative: the name always stands beside it. */
export function StaffAvatar({
  name,
  actorId,
  photo,
  fallback,
  className,
  fallbackClassName,
}: {
  name: string;
  actorId?: string | null | undefined;
  /** Shown instead of the stored photo, for one just chosen. */
  photo?: string | undefined;
  /** Shown instead of initials when there is no name. */
  fallback?: ReactNode;
  className?: string;
  fallbackClassName?: string;
}) {
  const { photos } = useStaffPhotos();
  const source = photo ?? (actorId ? photos.get(actorId) : undefined);
  return (
    <Avatar aria-hidden="true" className={className}>
      {source ? <AvatarImage src={source} alt="" className="object-cover" /> : null}
      <AvatarFallback className={cn('text-xs font-medium', fallbackClassName)}>
        {fallback ?? initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
