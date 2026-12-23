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

export class FileSystemManager {
  private projectPath: string | null = null; // Used for Electron
  private projectRoot: FileSystemDirectoryHandle | null = null; // Used for Web

  private idPrefix = 'base';
  private sourceFilenames = new Map<string, string>();

  private acceptProject(project: Project, filename?: string): Project {
    const normalized = normalizeProject(project);
    this.idPrefix = normalized.idPrefix!;
    this.sourceFilenames.clear();
    this.sourceFilenames.set(
      `/${resourceFileKey('project', normalized.id)}`,
      filename ?? resourceFileKey('project', project.id),
    );
    return normalized;
  }

  /** Resolves logical IDs to their original file or a Windows-compatible filename. */
  resolveFilename(subDir: string, filename: string): string {
    const original = this.sourceFilenames.get(`${subDir}/${filename}`);
    if (original) return original;
    const definition = getResourceDefinition(subDir, filename);
    if (definition?.sourceKind) {
      const sourceDefinition = resourceRegistry[definition.sourceKind];
      const source = this.sourceFilenames.get(
        `${sourceDefinition.folder}/${filename.slice(0, -definition.extension.length)}${sourceDefinition.extension}`,
      );
      if (source)
        return `${source.slice(0, -sourceDefinition.extension.length)}${definition.extension}`;
    }
    const extension = getResourceDocumentExtension(filename);
    if (!extension) return filename;
    return `${resourceIdToFileStem(filename.slice(0, -extension.length), this.idPrefix)}${extension}`;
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
    const filename = this.resolveFilename('', key);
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
   * Load all maps from the maps/ directory
   */
  async loadAllMaps(): Promise<GameMap[]> {
    const maps = await this.readDirectory<GameMap>(
      resourceRegistry.location.folder,
      resourceRegistry.location.extension,
    );
    return maps.map((map) => deserializeMap(migrateMapToEncodedData(map) as unknown as WireMap));
  }

  /**
   * Load all tilesets from the tilesets/ directory
   */
  async loadAllTilesets(): Promise<Tileset[]> {
    return this.readDirectory<Tileset>(
      resourceRegistry.tileset.folder,
      resourceRegistry.tileset.extension,
    );
  }

  /**
   * Load all characters from characters/ (preferred) with legacy npcs/ fallback.
   */
  async loadAllCharacters(): Promise<Character[]> {
    const characters = await this.readDirectory<Character>(
      resourceRegistry.character.folder,
      resourceRegistry.character.extension,
      true,
    );
    if (characters.length > 0) return characters;
    const legacy = resourceRegistry.character.legacyFiles![0];
    return this.readDirectory<Character>(legacy.folder, legacy.extension, true);
  }

  /**
   * Load all items from items/ directory.
   */
  async loadAllItems(): Promise<Item[]> {
    return this.readDirectory<Item>(
      resourceRegistry.item.folder,
      resourceRegistry.item.extension,
      true,
    );
  }

  /**
   * Load all shops from shops/ directory.
   */
  async loadAllShops(): Promise<Shop[]> {
    return this.readDirectory<Shop>(
      resourceRegistry.shop.folder,
      resourceRegistry.shop.extension,
      true,
    );
  }

  async loadIslandPlanningResources<K extends IslandPlanningResourceKind>(
    kind: K,
  ): Promise<ResourceDocuments[K][]> {
    const { folder, extension } = resourceRegistry[kind];
    return this.readDirectory(folder, extension, true);
  }

  async loadPlantResources<K extends 'plant' | 'plant-element'>(kind: K): Promise<ResourceDocuments[K][]> {
    const { folder, extension } = resourceRegistry[kind];
    return this.readDirectory(folder, extension, true);
  }

  async loadAllObjects(): Promise<import('../types/object').ObjectDefinition[]> {
    return this.readDirectory<import('../types/object').ObjectDefinition>(
      resourceRegistry.object.folder,
      resourceRegistry.object.extension,
      true,
    );
  }

  async loadAllBuildingKits(): Promise<import('../types/building').BuildingKit[]> {
    return this.readDirectory<import('../types/building').BuildingKit>(
      resourceRegistry['building-kit'].folder,
      resourceRegistry['building-kit'].extension,
      true,
    );
  }

  async loadAllMaterials(): Promise<import('./buildings/buildingMaterial').BuildingMaterial[]> {
    return this.readDirectory<import('./buildings/buildingMaterial').BuildingMaterial>(
      resourceRegistry.material.folder,
      resourceRegistry.material.extension,
      true,
    );
  }

  async loadAllBuildings(): Promise<import('../types/building').Building[]> {
    return this.readDirectory<import('../types/building').Building>(
      resourceRegistry.building.folder,
      resourceRegistry.building.extension,
      true,
    );
  }

  /** Load quest sources; localization sidecars are exports, not quest documents. */
  async loadAllQuests(): Promise<import('../types/quest').Quest[]> {
    return this.readDirectory<import('../types/quest').Quest>(
      resourceRegistry.quest.folder,
      resourceRegistry.quest.extension,
      true,
    );
  }

  /** Load all NPC routines from routines/. */
  async loadAllRoutines(): Promise<import('../types/routine').Routine[]> {
    return this.readDirectory<import('../types/routine').Routine>(
      resourceRegistry.routine.folder,
      resourceRegistry.routine.extension,
      true,
    );
  }

  /**
   * Load all entity types from entities/ directory.
   */
  async loadAllEntityTypes(): Promise<EntityType[]> {
    return this.readDirectory<EntityType>(
      resourceRegistry.entity.folder,
      resourceRegistry.entity.extension,
      true,
    );
  }

  async loadDialogueById(id: string): Promise<DialogueDocument | null> {
    const dialogue = await this.readJson(
      resourceRegistry.dialogue.folder,
      resourceFileKey('dialogue', id),
    );
    return (dialogue as DialogueDocument | null) ?? null;
  }

  async loadAllCutscenes(): Promise<import('../types/cutscene').Cutscene[]> {
    return this.readDirectory('cutscenes', resourceRegistry.cutscene.extension, true);
  }

  async loadAllDialogues(): Promise<DialogueDocument[]> {
    const entries = await this.readDirectory<unknown>(
      resourceRegistry.dialogue.folder,
      resourceRegistry.dialogue.extension,
      true,
    );
    return entries.filter(isDialogueSourceDocument);
  }

  /**
   * Save a JSON file (Map, Tileset, or Project)
   */
  async saveJson(subDir: ResourceFolder, filename: string, data: unknown): Promise<void> {
    data = this.normalizeDocument(subDir, filename, data);
    const definition = getResourceDefinition(subDir, filename);
    if (definition && data && typeof data === 'object') {
      data = { ...data, $schema: resourceSchemaPath(definition.kind) };
    }
    filename = this.resolveFilename(subDir, filename);
    if (this.isElectron()) {
      await window.ipcRenderer.invoke('app:fs-write-json', {
        projectPath: this.projectPath,
        subDir,
        filename,
        data,
      });
    } else {
      if (!this.projectRoot) throw new Error('No project open.');
      const dir = subDir ? await this.projectRoot.getDirectoryHandle(subDir, { create: true }) : this.projectRoot;
      await this.writeJSONWeb(dir, filename, data);
    }
  }

  /**
   * Delete a JSON file
   */
  async deleteJson(subDir: ResourceFolder, filename: string): Promise<void> {
    filename = this.resolveFilename(subDir, filename);
    if (this.isElectron()) {
      await window.ipcRenderer.invoke('app:fs-delete-json', {
        projectPath: this.projectPath,
        subDir,
        filename,
      });
    } else {
      if (!this.projectRoot) throw new Error('No project open.');
      const dir = await this.projectRoot.getDirectoryHandle(subDir || '.', { create: false });
      await dir.removeEntry(filename);
    }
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

  /** Deletes a generated file at `relativePath` in the project that `saveProjectFile` wrote. */
  async deleteProjectFile(relativePath: string): Promise<void> {
    const parts = relativePath.split('/');
    const filename = parts.pop()!;
    if (this.isElectron()) {
      await window.ipcRenderer.invoke('app:fs-delete-json', { projectPath: this.projectPath, subDir: parts.join('/'), filename });
      return;
    }
    if (!this.projectRoot) throw new Error('No project open.');
    let dir = this.projectRoot;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: false });
    await dir.removeEntry(filename);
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
    filename = this.resolveFilename(subDir, filename);
    if (this.isElectron()) {
      const result = await window.ipcRenderer.invoke('app:fs-read-json', {
        projectPath: this.projectPath,
        subDir,
        filename,
      });
      return this.normalizeDocument(subDir, filename, result);
    } else {
      if (!this.projectRoot) throw new Error('No project open.');
      const dir = subDir
        ? await this.projectRoot.getDirectoryHandle(subDir, { create: false })
        : this.projectRoot;
      try {
        const fh = await dir.getFileHandle(filename);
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

  private async readDirectory<T>(
    subDir: string,
    extension: string,
    optional = false,
    excludedExtension?: string,
  ): Promise<T[]> {
    let entries: { filename: string; data: T }[] = [];
    if (this.isElectron()) {
      entries = await window.ipcRenderer.invoke('app:fs-read-dir', {
        projectPath: this.projectPath,
        subDir,
        includeFilenames: true,
      });
    } else {
      if (!this.projectRoot) throw new Error('No project open.');
      try {
        const dir = await this.projectRoot.getDirectoryHandle(subDir, { create: false });
        for await (const entry of dir.values()) {
          if (entry.kind !== 'file') continue;
          if (
            !entry.name.endsWith(extension) ||
            (excludedExtension && entry.name.endsWith(excludedExtension))
          )
            continue;
          const file = await (entry as FileSystemFileHandle).getFile();
          entries.push({ filename: entry.name, data: JSON.parse(await file.text()) as T });
        }
      } catch (error) {
        if (!optional || (error as { name?: string }).name !== 'NotFoundError') throw error;
      }
    }
    const results: T[] = [];
    for (const { filename, data } of entries) {
      if (
        !filename.endsWith(extension) ||
        (excludedExtension && filename.endsWith(excludedExtension))
      )
        continue;
      const normalized = this.normalizeDocument(subDir, filename, data);
      const id = (normalized as { id?: string }).id;
      if (id) this.sourceFilenames.set(`${subDir}/${id}${extension}`, filename);
      results.push(normalized);
    }
    assertUniqueResourceIds(
      results.filter(
        (entry): entry is T & { id: string } =>
          !!entry && typeof (entry as { id?: unknown }).id === 'string',
      ),
    );
    return results;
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
