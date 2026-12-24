import {
  getResourceDefinition,
  getResourceDocumentExtension,
  resourceRegistry,
  resourceFileKey,
  resourceSchemaPath,
  setSchemaRootFromProjectPath,
  type ResourceDocuments,
  type ResourceDocumentKind,
  type ResourceFolder,
  type IslandPlanningResourceKind,
  normalizeProject,
  normalizeResourceDocument,
} from './resourceRegistry';
/**
 * File System Access Abstraction
 * Handles interaction with the local file system using either
 * Electron IPC (Native) or Web File System Access API.
 */

import {
  Character,
  DialogueDocument,
  EntityType,
  Item,
  Shop,
  Map as GameMap,
  Project,
  Tileset,
} from '../types/schema';
import { migrateMapToEncodedData } from './tileRef';
import { deserializeMap, type WireMap } from './mapMigration';
import { assertUniqueResourceIds, resourceIdToFileStem } from './resourceIds';
import { useResourceInfoStore } from '../store/useResourceInfoStore';

// Types for Web API fallback
interface FileSystemHandle {
  kind: 'file' | 'directory';
  name: string;
}

interface FileSystemFileHandle extends FileSystemHandle {
  kind: 'file';
  getFile(): Promise<File>;
  createWritable(): Promise<FileSystemWritableFileStream>;
}

interface FileSystemDirectoryHandle extends FileSystemHandle {
  kind: 'directory';
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle>;
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileSystemDirectoryHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  values(): AsyncIterable<FileSystemHandle>;
}

interface FileSystemWritableFileStream extends WritableStream {
  write(data: Blob | BufferSource | string): Promise<void>;
  close(): Promise<void>;
}

declare global {
  interface Window {
    showDirectoryPicker(options?: {
      mode?: 'read' | 'readwrite';
    }): Promise<FileSystemDirectoryHandle>;
    showOpenFilePicker(options?: unknown): Promise<FileSystemFileHandle[]>;
  }
}

/** Marks a folder made in Vulcanus. */
const FOLDER_FILE = '.folder.json';

/** Types whose own editor edits their tags, so the open document holds them rather than the resource info. */
const taggedInDocument: ReadonlySet<ResourceDocumentKind> = new Set<ResourceDocumentKind>([
  'project', 'object', 'building', 'dialogue', 'island-element', 'island-specification', 'island-candidate',
]);

const movedPath = (path: string, moves: { from: string; to: string }[]) => {
  const move = moves.find(({ from }) => path === from || path.startsWith(`${from}/`));
  return move ? move.to + path.slice(move.from.length) : path;
};

function splitPath(relativePath: string) {
  const slash = relativePath.lastIndexOf('/');
  return { folder: relativePath.slice(0, Math.max(0, slash)), name: relativePath.slice(slash + 1) };
}

export class FileSystemManager {
  private projectPath: string | null = null; // Used for Electron
  private projectRoot: FileSystemDirectoryHandle | null = null; // Used for Web

  private idPrefix = 'base';
  /** Where each loaded resource lies in the project, by its type's folder and logical filename. */
  private sourcePaths = new Map<string, string>();

  private acceptProject(project: Project, filename?: string): Project {
    const normalized = normalizeProject(project);
    this.idPrefix = normalized.idPrefix!;
    this.sourcePaths.clear();
    useResourceInfoStore.setState({ folders: {}, tags: {}, keptFolders: [] });
    this.sourcePaths.set(
      `/${resourceFileKey('project', normalized.id)}`,
      filename ?? resourceFileKey('project', project.id),
    );
    return normalized;
  }

  /**
   * A file's project-relative path. A resource, named by its type's folder and logical filename, is found where it was
   * loaded from or moved to; a new one goes to its type's folder under a Windows-compatible filename.
   */
  resolvePath(subDir: string, filename: string): string {
    const inFolder = (name: string) => (subDir ? `${subDir}/${name}` : name);
    const known = this.sourcePaths.get(`${subDir}/${filename}`);
    if (known) return known;
    const definition = getResourceDefinition(subDir, filename);
    if (definition?.sourceKind) {
      const sourceDefinition = resourceRegistry[definition.sourceKind];
      const source = this.sourcePaths.get(
        `${sourceDefinition.folder}/${filename.slice(0, -definition.extension.length)}${sourceDefinition.extension}`,
      );
      if (source)
        return `${source.slice(0, -sourceDefinition.extension.length)}${definition.extension}`;
    }
    const extension = getResourceDocumentExtension(filename);
    if (!extension) return inFolder(filename);
    return inFolder(`${resourceIdToFileStem(filename.slice(0, -extension.length), this.idPrefix)}${extension}`);
  }

  /** Notes that a resource lies, or once saved will lie, in `folder`. */
  placeResource(kind: ResourceDocumentKind, id: string, folder: string): void {
    const { folder: subDir, extension } = resourceRegistry[kind];
    const name = `${resourceIdToFileStem(id, this.idPrefix)}${extension}`;
    this.sourcePaths.set(`${subDir}/${id}${extension}`, folder ? `${folder}/${name}` : name);
    useResourceInfoStore.setState(({ folders }) => ({ folders: { ...folders, [`${kind}:${id}`]: folder } }));
  }

  /** The file moves that bring resources into `folder`, each with the files generated from it, such as a quest's texts. */
  resourceMoves(resources: { kind: ResourceDocumentKind; id: string }[], folder: string) {
    return resources.flatMap(({ kind, id }) =>
      Object.values(resourceRegistry)
        .filter((definition) => definition.kind === kind || definition.sourceKind === kind)
        .map((definition) => {
          const from = this.resolvePath(definition.folder, resourceFileKey(definition.kind, id));
          const { name } = splitPath(from);
          // A new resource has no file until it is saved.
          return { from, to: folder ? `${folder}/${name}` : name, optional: true };
        }),
    ).filter(({ from, to }) => from !== to);
  }

  /**
   * Moves files or folders within the project, with their Unity `.meta` files. Resources stay found under their IDs.
   * Moving back is the same call with `from` and `to` swapped.
   */
  async moveFiles(moves: { from: string; to: string; optional?: boolean }[]): Promise<void> {
    if (!this.isElectron()) throw new Error('Moving files needs the desktop app.');
    await window.ipcRenderer.invoke('app:fs-move', { projectPath: this.projectPath, moves });
    for (const [key, path] of this.sourcePaths) this.sourcePaths.set(key, movedPath(path, moves));
    const { folders, keptFolders } = useResourceInfoStore.getState();
    const next = { ...folders };
    for (const { kind, folder: subDir, extension } of Object.values(resourceRegistry)) {
      for (const [key, path] of this.sourcePaths) {
        if (!key.startsWith(`${subDir}/`) || !key.endsWith(extension)) continue;
        const resource = `${kind}:${key.slice(subDir.length + 1, -extension.length)}`;
        if (resource in next) next[resource] = splitPath(path).folder;
      }
    }
    useResourceInfoStore.setState({ folders: next, keptFolders: keptFolders.map((folder) => movedPath(folder, moves)) });
  }

  async loadFolders(): Promise<void> {
    if (!this.isElectron()) return;
    const files: { path: string }[] = await window.ipcRenderer.invoke('app:fs-read-documents',
      { projectPath: this.projectPath, extension: FOLDER_FILE });
    useResourceInfoStore.setState({ keptFolders: files.map(({ path }) => splitPath(path).folder) });
  }

  /** Makes a folder that stays in the project while empty. */
  async createFolder(folder: string): Promise<void> {
    if (!this.isElectron()) throw new Error('Creating folders needs the desktop app.');
    await window.ipcRenderer.invoke('app:fs-write-json',
      { projectPath: this.projectPath, subDir: folder, filename: FOLDER_FILE, data: { formatVersion: 1 } });
    useResourceInfoStore.setState(({ keptFolders }) => ({ keptFolders: [...new Set([...keptFolders, folder])] }));
  }

  /** Removes an empty folder. */
  async removeFolder(folder: string): Promise<void> {
    if (!this.isElectron()) throw new Error('Removing folders needs the desktop app.');
    await window.ipcRenderer.invoke('app:fs-remove-folder', { projectPath: this.projectPath, folder });
    useResourceInfoStore.setState(({ keptFolders }) => ({ keptFolders: keptFolders.filter((kept) => kept !== folder) }));
  }

  /** Writes a resource's tags into its file, leaving unsaved edits of the resource unsaved. */
  async setTags(kind: ResourceDocumentKind, id: string, tags: string[]): Promise<void> {
    if (!this.isElectron()) throw new Error('Tagging needs the desktop app.');
    const { folder, name } = splitPath(this.resolvePath(resourceRegistry[kind].folder, resourceFileKey(kind, id)));
    const file = { projectPath: this.projectPath, subDir: folder, filename: name };
    const document = await window.ipcRenderer.invoke('app:fs-read-json', file);
    // A new resource has no file until it is saved, which writes its tags too.
    if (document) {
      if (tags.length) document.tags = tags;
      else delete document.tags;
      await window.ipcRenderer.invoke('app:fs-write-json', { ...file, data: document });
    }
    useResourceInfoStore.setState((state) => ({ tags: { ...state.tags, [`${kind}:${id}`]: tags } }));
  }

  private normalizeDocument<T>(subDir: string, filename: string, data: T): T {
    if (!data || typeof data !== 'object') return data;
    const definition = getResourceDefinition(subDir, filename);
    if (!definition) return data;
    if (definition.kind === 'project') return normalizeProject(data as unknown as Project) as T;
    // Legacy string tile references must be encoded before qualifying tilesetRefs.
    const prepared =
      definition.kind === 'location' ? migrateMapToEncodedData(data as unknown as GameMap) : data;
    return normalizeResourceDocument<ResourceDocumentKind>(
      prepared as ResourceDocuments[ResourceDocumentKind],
      definition.kind,
      this.idPrefix,
    ) as T;
  }

  isElectron(): boolean {
    return 'ipcRenderer' in window;
  }

  /**
   * Open a project by selecting .vproj (Electron)
   */
  async openProject(): Promise<{ project: Project; path: string }> {
    if (this.isElectron()) {
      const result = await window.ipcRenderer.invoke('app:open-project');
      if (!result) throw new Error('Open project cancelled.');

      this.projectPath = result.projectPath;
      setSchemaRootFromProjectPath(result.projectPath);
      return {
        project: this.acceptProject(result.project, result.projectFilename),
        path: result.projectPath,
      };
    } else {
      if (!window.showDirectoryPicker) {
        throw new Error('File System Access API not supported.');
      }

      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      this.projectRoot = handle;

      // Find any file matching '*.vproj' in the root directory.
      let projectFile: FileSystemFileHandle | null = null;
      for await (const entry of handle.values()) {
        if (entry.kind === 'file' && entry.name.endsWith(resourceRegistry.project.extension)) {
          projectFile = entry as FileSystemFileHandle;
          break;
        }
      }

      const file = await projectFile?.getFile();
      const text = await file?.text();
      const project = JSON.parse(text || '{}') as Project;
      return { project: this.acceptProject(project, projectFile?.name), path: handle.name };
    }
  }

  async reloadProject(projectId: string): Promise<Project> {
    const key = resourceFileKey('project', projectId);
    const filename = this.resolvePath('', key);
    const project = await this.readJson('', key) as Project | null;
    if (!project) throw new Error(`Could not read ${filename}.`);
    return this.acceptProject(project, filename);
  }

  /**
   * Load a project by its direct path (Electron only)
   */
  async loadProjectByPath(path: string): Promise<{ project: Project; path: string }> {
    if (this.isElectron()) {
      const result = await window.ipcRenderer.invoke('app:load-project-by-path', path);
      this.projectPath = result.projectPath;
      setSchemaRootFromProjectPath(result.projectPath);
      return {
        project: this.acceptProject(result.project, result.projectFilename),
        path: result.projectPath,
      };
    } else {
      throw new Error('Direct path loading not supported in browser.');
    }
  }

  /**
   * Create a new project structure.
   */
  async createProject(projectConfig: Project): Promise<{ path: string }> {
    projectConfig = this.acceptProject(projectConfig);
    if (this.isElectron()) {
      const result = await window.ipcRenderer.invoke('app:create-project', projectConfig);
      if (!result) throw new Error('Create project cancelled.');

      this.projectPath = result.projectPath;
      setSchemaRootFromProjectPath(result.projectPath);
      return { path: result.projectPath };
    } else {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      this.projectRoot = handle;

      await this.writeJSONWeb(handle, resourceFileKey('project', projectConfig.id), projectConfig);
      for (const folder of new Set(
        Object.values(resourceRegistry)
          .map((definition) => definition.folder)
          .filter(Boolean),
      )) {
        await handle.getDirectoryHandle(folder, { create: true });
      }
      await handle.getDirectoryHandle('assets', { create: true });

      return { path: handle.name };
    }
  }

  /**
   * Load all maps
   */
  async loadAllMaps(): Promise<GameMap[]> {
    const maps = await this.readDocuments<GameMap>(resourceRegistry.location);
    return maps.map((map) => deserializeMap(migrateMapToEncodedData(map) as unknown as WireMap));
  }

  /**
   * Load all tilesets
   */
  async loadAllTilesets(): Promise<Tileset[]> {
    return this.readDocuments<Tileset>(resourceRegistry.tileset);
  }

  /**
   * Load all characters, from the older .npc.json files if there are no others.
   */
  async loadAllCharacters(): Promise<Character[]> {
    const characters = await this.readDocuments<Character>(resourceRegistry.character);
    if (characters.length > 0) return characters;
    const legacy = resourceRegistry.character.legacyFiles![0];
    return this.readDocuments<Character>({ kind: 'character', ...legacy });
  }

  /**
   * Load all items.
   */
  async loadAllItems(): Promise<Item[]> {
    return this.readDocuments<Item>(resourceRegistry.item);
  }

  /**
   * Load all shops.
   */
  async loadAllShops(): Promise<Shop[]> {
    return this.readDocuments<Shop>(resourceRegistry.shop);
  }

  async loadIslandPlanningResources<K extends IslandPlanningResourceKind>(
    kind: K,
  ): Promise<ResourceDocuments[K][]> {
    return this.readDocuments(resourceRegistry[kind]);
  }

  async loadPlantResources<K extends 'plant' | 'plant-element'>(kind: K): Promise<ResourceDocuments[K][]> {
    return this.readDocuments(resourceRegistry[kind]);
  }

  async loadBiomes(): Promise<ResourceDocuments['biome'][]> {
    return this.readDocuments(resourceRegistry.biome);
  }

  async loadAllObjects(): Promise<import('../types/object').ObjectDefinition[]> {
    return this.readDocuments<import('../types/object').ObjectDefinition>(resourceRegistry.object);
  }

  async loadAllBuildingKits(): Promise<import('../types/building').BuildingKit[]> {
    return this.readDocuments<import('../types/building').BuildingKit>(resourceRegistry['building-kit']);
  }

  async loadAllMaterials(): Promise<import('./buildings/buildingMaterial').BuildingMaterial[]> {
    return this.readDocuments<import('./buildings/buildingMaterial').BuildingMaterial>(resourceRegistry.material);
  }

  async loadAllBuildings(): Promise<import('../types/building').Building[]> {
    return this.readDocuments<import('../types/building').Building>(resourceRegistry.building);
  }

  /** Load quest sources; localization sidecars are exports, not quest documents. */
  async loadAllQuests(): Promise<import('../types/quest').Quest[]> {
    return this.readDocuments<import('../types/quest').Quest>(resourceRegistry.quest);
  }

  /** Load all NPC routines. */
  async loadAllRoutines(): Promise<import('../types/routine').Routine[]> {
    return this.readDocuments<import('../types/routine').Routine>(resourceRegistry.routine);
  }

  /**
   * Load all entity types.
   */
  async loadAllEntityTypes(): Promise<EntityType[]> {
    return this.readDocuments<EntityType>(resourceRegistry.entity);
  }

  async loadDialogueById(id: string): Promise<DialogueDocument | null> {
    const dialogue = await this.readJson(
      resourceRegistry.dialogue.folder,
      resourceFileKey('dialogue', id),
    );
    return (dialogue as DialogueDocument | null) ?? null;
  }

  async loadAllCutscenes(): Promise<import('../types/cutscene').Cutscene[]> {
    return this.readDocuments(resourceRegistry.cutscene);
  }

  async loadAllDialogues(): Promise<DialogueDocument[]> {
    const entries = await this.readDocuments<unknown>(resourceRegistry.dialogue);
    return entries.filter(isDialogueSourceDocument);
  }

  /**
   * Save a JSON file (Map, Tileset, or Project)
   */
  async saveJson(subDir: ResourceFolder, filename: string, data: unknown): Promise<void> {
    data = this.normalizeDocument(subDir, filename, data);
    const definition = getResourceDefinition(subDir, filename);
    if (definition && data && typeof data === 'object') {
      const { folderPath, ...document } = data as { id?: string; folderPath?: string; tags?: string[] };
      if (definition.kind !== 'project' && !definition.sourceKind && document.id) {
        const key = `${definition.kind}:${document.id}`;
        // Only a new resource names its folder; from then on the file's place says it.
        if (!(key in useResourceInfoStore.getState().folders))
          this.placeResource(definition.kind, document.id, folderPath ?? definition.folder);
        if (!taggedInDocument.has(definition.kind)) {
          const tags = useResourceInfoStore.getState().tags[key];
          if (tags?.length) document.tags = tags;
          else delete document.tags;
        }
      }
      data = { ...document, $schema: resourceSchemaPath(definition.kind, splitPath(this.resolvePath(subDir, filename)).folder) };
    }
    const target = splitPath(this.resolvePath(subDir, filename));
    if (this.isElectron()) {
      await window.ipcRenderer.invoke('app:fs-write-json', {
        projectPath: this.projectPath,
        subDir: target.folder,
        filename: target.name,
        data,
      });
    } else {
      if (!this.projectRoot) throw new Error('No project open.');
      await this.writeJSONWeb(await this.webDirectory(target.folder, true), target.name, data);
    }
  }

  /**
   * Delete a JSON file
   */
  async deleteJson(subDir: ResourceFolder, filename: string): Promise<void> {
    await this.deleteProjectFile(this.resolvePath(subDir, filename));
    const definition = getResourceDefinition(subDir, filename);
    if (!definition || definition.sourceKind) return;
    this.sourcePaths.delete(`${subDir}/${filename}`);
    const key = `${definition.kind}:${filename.slice(0, -definition.extension.length)}`;
    useResourceInfoStore.setState(({ folders, tags }) => {
      const left = { folders: { ...folders }, tags: { ...tags } };
      delete left.folders[key];
      delete left.tags[key];
      return left;
    });
  }

  /**
   * Save an asset file (image, etc.) in assets/, or in an assets/ subfolder such as "portraits/fabia".
   */
  async saveAsset(filename: string, blob: Blob, folder?: string): Promise<string> {
    if (folder !== undefined && !/^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/.test(folder)) {
      throw new Error(`Invalid asset folder "${folder}".`);
    }
    if (this.isElectron()) {
      const buffer = await blob.arrayBuffer();
      return await window.ipcRenderer.invoke('app:fs-write-asset', {
        projectPath: this.projectPath,
        filename,
        folder,
        buffer: new Uint8Array(buffer),
      });
    } else {
      if (!this.projectRoot) throw new Error('No project open.');
      let dir = await this.projectRoot.getDirectoryHandle('assets', { create: true });
      for (const part of folder ? folder.split('/') : []) {
        dir = await dir.getDirectoryHandle(part, { create: true });
      }
      const fileHandle = await dir.getFileHandle(filename, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return folder ? `assets/${folder}/${filename}` : `assets/${filename}`;
    }
  }

  /** Write a generated file at `relativePath` in the project, such as a building's bake for the game. */
  async saveProjectFile(relativePath: string, blob: Blob): Promise<void> {
    if (!/^[a-z0-9_~-]+(\/[a-z0-9_~.-]+)+$/i.test(relativePath) || relativePath.includes('..'))
      throw new Error(`Invalid project file "${relativePath}".`);
    if (this.isElectron()) {
      await window.ipcRenderer.invoke('app:fs-write-file', {
        projectPath: this.projectPath,
        relativePath,
        buffer: new Uint8Array(await blob.arrayBuffer()),
      });
      return;
    }
    if (!this.projectRoot) throw new Error('No project open.');
    const parts = relativePath.split('/');
    let dir = this.projectRoot;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
    const writable = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
    await writable.write(blob);
    await writable.close();
  }

  /** Deletes the file at `relativePath` in the project. */
  async deleteProjectFile(relativePath: string): Promise<void> {
    const { folder, name } = splitPath(relativePath);
    if (this.isElectron()) {
      await window.ipcRenderer.invoke('app:fs-delete-json', { projectPath: this.projectPath, subDir: folder, filename: name });
      return;
    }
    await (await this.webDirectory(folder, false)).removeEntry(name);
  }

  /**
   * Load an asset file as a Blob
   */
  async loadAsset(relativePath: string): Promise<Blob> {
    if (this.isElectron()) {
      const data = await window.ipcRenderer.invoke('app:fs-read-asset', {
        projectPath: this.projectPath,
        relativePath,
      });
      return new Blob([data]);
    } else {
      if (!this.projectRoot) throw new Error('No project open.');
      const parts = relativePath.split('/');
      let currentDir = this.projectRoot;
      for (let i = 0; i < parts.length - 1; i++) {
        currentDir = await currentDir.getDirectoryHandle(parts[i], { create: false });
      }
      const fileHandle = await currentDir.getFileHandle(parts[parts.length - 1]);
      return await fileHandle.getFile();
    }
  }

  /** Opens a project file in the app the system uses for it, such as Aseprite for a texture. */
  async openInDefaultApp(relativePath: string): Promise<void> {
    if (!this.isElectron()) throw new Error('Opening files needs the desktop app.');
    await window.ipcRenderer.invoke('app:open-in-default-app', { projectPath: this.projectPath, relativePath });
  }

  /**
   * Builds the material library as a Blender asset library and adds it to Blender's preferences; returns the
   * project-relative path of the written .blend file.
   */
  async buildBlenderMaterialLibrary(pixelsPerTile: number,
    materials: { id: string; name: string; category: string; png: Uint8Array }[]): Promise<string> {
    if (!this.isElectron()) throw new Error('Building the Blender library needs the desktop app.');
    return await window.ipcRenderer.invoke('blender:build-material-library',
      { projectPath: this.projectPath, pixelsPerTile, materials });
  }

  /** Exports a kit manifest's pieces from its Blender file and measures them into it; returns how many there are. */
  async exportKitPieces(manifestPath: string): Promise<number> {
    if (!this.isElectron()) throw new Error('Exporting pieces needs the desktop app.');
    return await window.ipcRenderer.invoke('blender:export-kit-pieces', { projectPath: this.projectPath, manifestPath });
  }

  /**
   * Sets how a boxed piece of a kit manifest stretches, as spans across (`x`) and up (`y`) in art pixels; none for a
   * piece that does not. The manifest is written, so every kit laid from it reloads.
   */
  async setPieceStretch(manifestPath: string, pieceId: string, stretch: { x?: [number, number]; y?: [number, number]; repeat?: boolean }) {
    if (!this.isElectron()) throw new Error('Editing a kit manifest needs the desktop app.');
    await window.ipcRenderer.invoke('kit:set-piece-stretch', { projectPath: this.projectPath, manifestPath, pieceId, stretch });
  }

  async setKitManifestEntry(
    manifestPath: string, section: 'sprites' | 'profileOverrides', id: string,
    entry: import('./buildings/kitManifestEntries').DetailSprite | import('./buildings/kitManifestEntries').RoofProfile | null,
    isNew: boolean,
  ) {
    if (!this.isElectron()) throw new Error('Editing a kit manifest needs the desktop app.');
    await window.ipcRenderer.invoke('kit:set-manifest-entry', {
      projectPath: this.projectPath, manifestPath, section, id, entry, isNew,
    });
  }

  /** Opens a project file, such as a kit's pieces, in Blender. */
  async openInBlender(relativePath: string): Promise<void> {
    if (!this.isElectron()) throw new Error('Opening Blender needs the desktop app.');
    await window.ipcRenderer.invoke('blender:open', { projectPath: this.projectPath, relativePath });
  }

  async selectAsset(mode: boolean | 'glb' = false): Promise<string | null> {
    if (this.isElectron()) {
      return await window.ipcRenderer.invoke('app:select-asset', mode);
    }
    return null; // Browser should use standard <input type="file">
  }

  /**
   * Read an arbitrary JSON file from the project (root or subdir)
   */
  async readJson(subDir: string, filename: string): Promise<unknown | null> {
    const { folder, name } = splitPath(this.resolvePath(subDir, filename));
    if (this.isElectron()) {
      const result = await window.ipcRenderer.invoke('app:fs-read-json', {
        projectPath: this.projectPath,
        subDir: folder,
        filename: name,
      });
      return this.normalizeDocument(subDir, filename, result);
    } else {
      const dir = await this.webDirectory(folder, false);
      try {
        const fh = await dir.getFileHandle(name);
        const file = await fh.getFile();
        const text = await file.text();
        return this.normalizeDocument(subDir, filename, JSON.parse(text));
      } catch (e) {
        return null;
      }
    }
  }

  async readFileAsBlob(filePath: string): Promise<Blob> {
    if (this.isElectron()) {
      const data = await window.ipcRenderer.invoke('app:read-file-buffer', filePath);
      return new Blob([data]);
    }
    throw new Error('Direct file reading from path is only supported in Electron.');
  }

  /** Every document of a type, wherever it lies in the project. */
  private async readDocuments<T>({ kind, folder: subDir, extension }:
    { kind?: ResourceDocumentKind; folder: string; extension: string }): Promise<T[]> {
    const entries: { path: string; data: T }[] = this.isElectron()
      ? await window.ipcRenderer.invoke('app:fs-read-documents', { projectPath: this.projectPath, extension })
      : await this.readWebDocuments<T>(await this.webDirectory('', false), '', extension);
    const results: T[] = [];
    const folders: Record<string, string> = {};
    const tags: Record<string, string[]> = {};
    for (const { path, data } of entries) {
      const normalized = this.normalizeDocument(subDir, splitPath(path).name, data);
      const id = (normalized as { id?: string }).id;
      if (id) {
        this.sourcePaths.set(`${subDir}/${id}${extension}`, path);
        if (kind) {
          folders[`${kind}:${id}`] = splitPath(path).folder;
          const authored = (data as { tags?: string[] }).tags;
          if (authored) tags[`${kind}:${id}`] = authored;
        }
      }
      results.push(normalized);
    }
    useResourceInfoStore.setState((state) => ({ folders: { ...state.folders, ...folders }, tags: { ...state.tags, ...tags } }));
    assertUniqueResourceIds(
      results.filter(
        (entry): entry is T & { id: string } =>
          !!entry && typeof (entry as { id?: unknown }).id === 'string',
      ),
    );
    return results;
  }

  private async webDirectory(folder: string, create: boolean): Promise<FileSystemDirectoryHandle> {
    if (!this.projectRoot) throw new Error('No project open.');
    let directory = this.projectRoot;
    for (const part of folder ? folder.split('/') : []) directory = await directory.getDirectoryHandle(part, { create });
    return directory;
  }

  private async readWebDocuments<T>(directory: FileSystemDirectoryHandle, folder: string, extension: string) {
    const found: { path: string; data: T }[] = [];
    for await (const entry of directory.values()) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        if (entry.name !== 'baked') found.push(...await this.readWebDocuments<T>(entry as FileSystemDirectoryHandle, path, extension));
      } else if (entry.name.endsWith(extension)) {
        found.push({ path, data: JSON.parse(await (await (entry as FileSystemFileHandle).getFile()).text()) as T });
      }
    }
    return found;
  }

  private async writeJSONWeb(
    dirHandle: FileSystemDirectoryHandle,
    filename: string,
    data: unknown,
  ): Promise<void> {
    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(data, null, 2));
    await writable.close();
  }
}

export const fileSystem = new FileSystemManager();

function isDialogueSourceDocument(value: unknown): value is DialogueDocument {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    Array.isArray(record.nodes) &&
    typeof record.id === 'string' &&
    typeof record.name === 'string' &&
    // Identify the schema itself so the incorrect parent path written by older
    // exports does not prevent opening and re-saving a source with the fixed path.
    typeof record.$schema === 'string' &&
    record.$schema.split(/[\\/]/).pop() === resourceRegistry.dialogue.schemaFile
  );
}
