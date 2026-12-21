import { useCallback, useMemo } from 'react';
import type { ArchitectureKit } from '../../../lib/buildings/architectureKit';
import type { KitAppearance } from '../../../lib/buildings/kitAppearance';
import type { LibraryAsset } from '../../common/AssetLibraryPicker';
import { renderModuleThumbnail } from './kitThumbnails';

type ModuleCard = LibraryAsset & { module: KitAppearance['modules'][number] };

export function useModuleLibrary(kit: ArchitectureKit) {
  const cards = useMemo((): ModuleCard[] => kit.appearance.modules.map((module) => {
    const { id, name, width, depth, open, pieces, roof } = module;
    const detail = open ? `${pieces.length} ${pieces.length === 1 ? 'piece' : 'pieces'}` : `${roof.kind} roof`;
    return { id, name, module, category: open ? 'Open' : 'Enclosed', detail: `${width} × ${depth} tiles · ${detail}` };
  }), [kit]);
  const loadThumbnail = useCallback(({ module }: ModuleCard, signal: AbortSignal) =>
    renderModuleThumbnail(kit, module, signal), [kit]);
  return { cards, loadThumbnail };
}
