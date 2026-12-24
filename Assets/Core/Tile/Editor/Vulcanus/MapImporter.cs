using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Core.Catalogs;
using Core.Catalogs.Editor;
using Core.Location;
using Core.Music;
using Core.Spawning;
using Core.Spawning.Editor;
using Core.Tile.Vulcanus;
using Core.Tile.Water;
using Core.World;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Tilemaps;
using Object = UnityEngine.Object;

namespace Core.Tile.Editor.Vulcanus
{
    internal static class MapImporter
    {
        private const float DefaultOverlayAlpha = 0.5f;

        // A Vulcanus project draws its terrain maps in the one terrain style in its folder.
        private static TerrainMapStyle FindTerrainStyle(string projectAssetPath, string mapPath)
        {
            if (string.IsNullOrEmpty(projectAssetPath))
                throw new InvalidOperationException($"Terrain map '{mapPath}' needs its Vulcanus project for the terrain style.");
            var folder = Path.GetDirectoryName(projectAssetPath).Replace('\\', '/');
            var guids = AssetDatabase.FindAssets("t:" + nameof(TerrainMapStyle), new[] { folder });
            if (guids.Length != 1)
                throw new InvalidOperationException(
                    $"Vulcanus project '{folder}' needs exactly one {nameof(TerrainMapStyle)} asset for its terrain maps, found {guids.Length}.");
            return AssetDatabase.LoadAssetAtPath<TerrainMapStyle>(AssetDatabase.GUIDToAssetPath(guids[0]));
        }

        public static void ImportMap(AssetImportContext ctx, int shorelineDistancePixels = 32)
        {
            var map = MapDtoLoader.Load(ctx.assetPath);
            ctx.DependsOnCustomDependency(CatalogDiscovery.DependencyName<SpawnedObject>());
            var spawnCatalog = AssetDatabase.LoadAssetAtPath<DefinitionCatalog>(SpawnableCatalogEditor.CatalogPath);

            var projectAssetPath = VulcanusImportHelpers.FindProjectAssetPath(ctx.assetPath);
            VulcanusProject project = null;
            VulcanusWorldCatalog catalog = null;
            var tileSize = 16;
            if (!string.IsNullOrEmpty(projectAssetPath))
            {
                VulcanusImportHelpers.AddDependency(ctx, projectAssetPath);
                project = AssetDatabase.LoadAssetAtPath<VulcanusProject>(projectAssetPath);
                tileSize = project != null
                    ? Mathf.Max(1, project.TileSize)
                    : VulcanusImportHelpers.GetProjectTileSize(projectAssetPath);
                catalog = VulcanusProjectRegistry.FindWorldCatalogForProject(projectAssetPath);
                if (catalog) VulcanusImportHelpers.AddDependency(ctx, AssetDatabase.GetAssetPath(catalog));
            }

            if (map is IndoorMapDto indoor)
                ImportIndoorMap(ctx, indoor, projectAssetPath, project, catalog, spawnCatalog, tileSize, shorelineDistancePixels);
            else if (map is OutdoorMapDto outdoor)
                ImportOutdoorMap(ctx, outdoor, projectAssetPath, project, catalog, spawnCatalog, tileSize, shorelineDistancePixels);
            else
                throw new InvalidOperationException($"Unsupported map DTO type '{map?.GetType().Name}'.");
        }

        private static Dictionary<string, VulcanusObjectAsset> LoadObjectAssets(
            AssetImportContext ctx,
            string projectAssetPath,
            IEnumerable<MapObjectInstanceDto> instances)
        {
            var objectPaths = VulcanusImportHelpers.BuildObjectIndex(ctx.assetPath, projectAssetPath);
            var objectsById = new Dictionary<string, VulcanusObjectAsset>(StringComparer.Ordinal);
            foreach (var placed in instances)
            {
                if (objectsById.ContainsKey(placed.ObjectId)) continue;
                if (!objectPaths.TryGetValue(placed.ObjectId, out var objectPath))
                    throw new InvalidOperationException($"Object '{placed.Id}' references missing object '{placed.ObjectId}'.");
                VulcanusImportHelpers.AddDependency(ctx, objectPath);
                var placedObject = AssetDatabase.LoadAssetAtPath<VulcanusObjectAsset>(objectPath);
                if (!placedObject)
                    throw new InvalidOperationException($"Object '{placed.ObjectId}' at '{objectPath}' has not imported successfully.");
                if (!placedObject.Prefab)
                    throw new InvalidOperationException($"Object '{placed.Id}' places '{placed.ObjectId}', which has no tiles.");
                objectsById.Add(placed.ObjectId, placedObject);
            }
            return objectsById;
        }

        private static void ImportOutdoorMap(
            AssetImportContext ctx,
            OutdoorMapDto dto,
            string projectAssetPath,
            VulcanusProject project,
            VulcanusWorldCatalog catalog,
            DefinitionCatalog spawnCatalog,
            int tileSize,
            int shorelineDistancePixels)
        {
            var terrainStyle = FindTerrainStyle(projectAssetPath, ctx.assetPath);
            var mapId = !string.IsNullOrEmpty(dto.Id) ? dto.Id : VulcanusImportHelpers.GetBaseName(ctx.assetPath);
            var mapName = !string.IsNullOrEmpty(dto.Name) ? dto.Name : mapId;
            var width = Math.Max(1, dto.Width);
            var height = Math.Max(1, dto.Height);
            var tilesetPaths = VulcanusImportHelpers.BuildTilesetIndex(ctx.assetPath, projectAssetPath);
            var objectsById = LoadObjectAssets(ctx, projectAssetPath, dto.Objects ?? new List<MapObjectInstanceDto>());

            var mapRoot = new GameObject(string.IsNullOrEmpty(mapName) ? mapId : mapName);
            try
            {
                var mapComponent = mapRoot.AddComponent<VulcanusImportedMap>();
                mapRoot.AddComponent<GameSceneScope>();
                mapComponent.Configure(mapId, mapName, width, height, tileSize);
                ImportMusic(ctx, mapRoot, dto.Metadata, mapId);

                var gridGo = new GameObject("Grid");
                gridGo.transform.SetParent(mapRoot.transform, false);
                var grid = gridGo.AddComponent<Grid>();
                grid.cellLayout = GridLayout.CellLayout.Rectangle;
                grid.cellSize = Vector3.one;

                var objectSource = new GameObject("Object source").transform;
                objectSource.SetParent(mapRoot.transform, false);

                var terrainCells = new List<VulcanusImportedMap.TerrainCell>();
                var groundWeights = dto.Ground != null
                    ? ExtractGround(dto.Ground, mapId, width, height, terrainCells)
                    : Array.Empty<VulcanusImportedMap.TerrainWeights>();

                var placedObjects = new List<VulcanusImportedMap.PlacedObject>();
                SpawnObjects(objectSource, dto.Objects, "Objects", 0, height, tileSize, objectsById, placedObjects, flatWalls: null);

                var placedBuildings = PlaceBuildings(ctx, dto.Buildings, projectAssetPath, height).ToList();
                var stamps = PlaceStamps(ctx, dto.Stamps, tilesetPaths, mapId, width, height, tileSize).ToList();

                var waterSources = new List<Tilemap>();
                var drawnWater = new Dictionary<Tilemap, List<DrawnWaterBody>>();
                if (dto.Water?.Mask != null && dto.Water.Bodies?.Count > 0)
                {
                    var drawnTilemap = CreateTilemapLayer(gridGo.transform, "Water", 0, 1f, "ground", addCollider: true);
                    drawnWater.Add(drawnTilemap, DrawnWaterImporter.Import(ctx, drawnTilemap, dto.Water.Bodies, dto.Water.Mask, "Water", width, height, tileSize));
                    waterSources.Add(drawnTilemap);
                }

                mapComponent.SetNavigationCostGrid(
                    NavigationCostGridBuilder.BuildOutdoor(dto.Objects, dto.Water, objectsById, width, height, tileSize));

                var swellDirection = WaterTilemapImporter.ParseSwellDirection(dto.Metadata?.SwellDirection);
                mapComponent.SetSwellDirection(swellDirection);
                var oceanProfileName = dto.Metadata?.OceanProfile;
                if (!string.IsNullOrEmpty(oceanProfileName) &&
                    !string.Equals(oceanProfileName, "default", StringComparison.OrdinalIgnoreCase))
                {
                    var oceanProfile = WaterTilemapImporter.LoadProfile(oceanProfileName, ctx);
                    if (oceanProfile.material.shader.name != WaterProfile.OceanShaderName)
                        throw new InvalidOperationException(
                            $"Map '{mapId}' oceanProfile '{oceanProfileName}' must use the '{WaterProfile.OceanShaderName}' shader.");
                    mapComponent.SetOceanProfile(oceanProfile);
                }
                WaterTilemapImporter.ImportAll(ctx, waterSources, tileSize, width, height, shorelineDistancePixels, drawnWater, swellDirection);

                var persistentEntities = new List<AuthoredSpawnPlacement>();
                SpawnEntities(mapRoot.transform, dto.Entities, "Entities", height, tileSize, catalog, spawnCatalog, ctx, persistentEntities);

                var anchorsById = VulcanusMapTriggerImporter.SpawnAnchors(mapRoot.transform, dto.Anchors ?? new List<AnchorDto>(), height, tileSize);
                VulcanusMapTriggerImporter.SpawnTriggers(mapRoot.transform, dto.LocationLinks, dto.Triggers ?? new List<MapTriggerDto>(),
                    anchorsById, height, tileSize, catalog);

                var overlayTilemap = CreateTilemapLayer(gridGo.transform, "Overlay", 999, DefaultOverlayAlpha);
                var terrainTilemap = CreateTilemapLayer(gridGo.transform, "Terrain", 0, 1f);
                terrainTilemap.gameObject.SetActive(false);

                mapComponent.SetTilemaps(terrainTilemap, null, null, null, overlayTilemap);
                mapComponent.SetFloorSurfaces(Array.Empty<Tilemap>());
                mapComponent.SetFloorSupport(Array.Empty<BoxCollider>());
                mapComponent.SetTerrainCells(terrainCells.ToArray());
                mapComponent.SetGroundWeights(groundWeights);
                mapComponent.SetPersistentEntities(persistentEntities.ToArray());
                mapComponent.SetPlacedObjects(placedObjects.ToArray());
                mapComponent.SetPlacedBuildings(placedBuildings.ToArray());
                mapComponent.SetStamps(stamps.ToArray());
                mapComponent.SetDrawnWater(drawnWater.Keys.ToArray(), drawnWater.Values.Select(DrawnWaterMask).ToArray());
                mapComponent.SetRoads(ImportRoads(dto.Roads, mapId, height), Array.Empty<VulcanusImportedMap.TerrainCell>());

                if (dto.Relief != null) ImportRelief(mapComponent, dto.Relief, mapId, width, height);
                else mapComponent.SetRelief(new int[width * height], new TileSlope[width * height], Array.Empty<Vector2Int>());

                if (dto.Relief?.RockHeights != null || (dto.Relief?.RockPieces != null && dto.Relief.RockPieces.HasValues))
                    mapComponent.SetRock(LoadRock(ctx, mapId));

                mapComponent.SetCliffs(LoadCliffs(ctx, mapId, mapComponent.ReliefLevels));

                var stylePath = AssetDatabase.GetAssetPath(terrainStyle);
                foreach (var dependency in AssetDatabase.GetDependencies(stylePath))
                    ctx.DependsOnArtifact(dependency);
                var assetIndex = 0;
                if (!project)
                    throw new InvalidOperationException($"3D terrain map '{mapId}' needs its Vulcanus project for the game light.");
                TerrainMap.Bake(mapComponent, terrainStyle, project.GameLight,
                    asset => ctx.AddObjectToAsset($"terrain-{assetIndex++}", asset));
                foreach (Transform layer in gridGo.transform)
                    if (layer != overlayTilemap.transform) layer.gameObject.SetActive(false);
                objectSource.gameObject.SetActive(false);

                ctx.AddObjectToAsset("map", mapRoot);
                ctx.SetMainObject(mapRoot);
                ctx.AddObjectToAsset("locationData", BuildLocationData(mapId, mapName, dto.Metadata, ctx.assetPath));
            }
            catch
            {
                Object.DestroyImmediate(mapRoot);
                throw;
            }
        }

        private static void ImportIndoorMap(
            AssetImportContext ctx,
            IndoorMapDto dto,
            string projectAssetPath,
            VulcanusProject project,
            VulcanusWorldCatalog catalog,
            DefinitionCatalog spawnCatalog,
            int tileSize,
            int shorelineDistancePixels)
        {
            var mapId = !string.IsNullOrEmpty(dto.Id) ? dto.Id : VulcanusImportHelpers.GetBaseName(ctx.assetPath);
            var mapName = !string.IsNullOrEmpty(dto.Name) ? dto.Name : mapId;
            var width = Math.Max(1, dto.Width);
            var height = Math.Max(1, dto.Height);

            var tilesetPaths = VulcanusImportHelpers.BuildTilesetIndex(ctx.assetPath, projectAssetPath);
            var tilesetsByIndex = new List<VulcanusTilesetAsset>();
            foreach (var refId in dto.TilesetRefs)
            {
                if (string.IsNullOrWhiteSpace(refId) || !tilesetPaths.TryGetValue(refId, out var tilesetAssetPath))
                    throw new InvalidOperationException($"Map '{mapId}' references missing tileset '{refId}'.");
                VulcanusImportHelpers.AddDependency(ctx, tilesetAssetPath);
                var tileset = AssetDatabase.LoadAssetAtPath<VulcanusTilesetAsset>(tilesetAssetPath);
                if (!tileset)
                    throw new InvalidOperationException($"Tileset '{refId}' at '{tilesetAssetPath}' has not imported successfully.");
                tilesetsByIndex.Add(tileset);
            }

            var objectsById = LoadObjectAssets(ctx, projectAssetPath, dto.Layers.SelectMany(layer => layer.ObjectInstances));

            var mapRoot = new GameObject(string.IsNullOrEmpty(mapName) ? mapId : mapName);
            try
            {
                var mapComponent = mapRoot.AddComponent<VulcanusImportedMap>();
                mapRoot.AddComponent<GameSceneScope>();
                mapComponent.Configure(mapId, mapName, width, height, tileSize);
                ImportMusic(ctx, mapRoot, dto.Metadata, mapId);

                var gridGo = new GameObject("Grid");
                gridGo.transform.SetParent(mapRoot.transform, false);
                var grid = gridGo.AddComponent<Grid>();
                grid.cellLayout = GridLayout.CellLayout.Rectangle;
                grid.cellSize = Vector3.one;
                var floorRoots = ImportFloors(mapRoot.transform, dto, mapId);
                Transform ContentRoot(string floor) => floor == null ? mapRoot.transform : floorRoots[floor];

                Tilemap terrainTilemap = null;
                var terrainCells = new List<VulcanusImportedMap.TerrainCell>();
                var persistentEntities = new List<AuthoredSpawnPlacement>();
                void SpawnFloorEntities(string floor, IReadOnlyList<EntityInstanceDto> entities, string groupName)
                {
                    var persistentBefore = persistentEntities.Count;
                    SpawnEntities(ContentRoot(floor), entities, groupName, height, tileSize, catalog, spawnCatalog, ctx, persistentEntities);
                    if (floor != null && persistentEntities.Count > persistentBefore)
                        throw new InvalidOperationException(
                            $"Map '{mapId}' puts persistent entity '{persistentEntities[^1].id}' on floor '{floor}'; persistent entities go on every floor for now.");
                }
                var waterSources = new List<Tilemap>();
                var drawnWater = new Dictionary<Tilemap, List<DrawnWaterBody>>();
                var placedObjects = new List<VulcanusImportedMap.PlacedObject>();
                var floorSurfaces = new List<Tilemap>();
                var floorSupport = new List<BoxCollider>();
                var flatWalls = new List<Collider2D>();

                foreach (var layer in dto.Layers)
                {
                    if (layer.FloorSurface && (!layer.Visible || layer.Data == null ||
                        !(layer.Kind.Equals("visual", StringComparison.OrdinalIgnoreCase) ||
                          layer.Kind.Equals("terrain", StringComparison.OrdinalIgnoreCase))))
                        throw new InvalidOperationException($"Map '{mapId}' floor surface layer '{layer.Name}' must be a visible indoor visual or terrain tile layer with data.");
                    if (!layer.Visible) continue;

                    if (string.Equals(layer.Kind, "object", StringComparison.OrdinalIgnoreCase))
                    {
                        SpawnObjects(ContentRoot(layer.Floor), layer.ObjectInstances, layer.Name, layer.ZOrder, height, tileSize,
                            objectsById, placedObjects, flatWalls);
                        continue;
                    }

                    if (string.Equals(layer.Kind, "water", StringComparison.OrdinalIgnoreCase))
                    {
                        var drawnTilemap = CreateTilemapLayer(layer.Floor == null ? gridGo.transform : floorRoots[layer.Floor],
                            layer.Name, layer.ZOrder, layer.Opacity, layer.SortingLayer, addCollider: true);
                        drawnWater.Add(drawnTilemap, DrawnWaterImporter.Import(ctx, drawnTilemap, layer, width, height, tileSize));
                        waterSources.Add(drawnTilemap);
                        continue;
                    }

                    if (layer.Data == null)
                    {
                        SpawnFloorEntities(layer.Floor, layer.Entities, $"{layer.Name}_Entities");
                        continue;
                    }

                    var hasTileCollision = layer.Kind.Equals("visual", StringComparison.OrdinalIgnoreCase) ||
                                           layer.Kind.Equals("terrain", StringComparison.OrdinalIgnoreCase);
                    var tilemap = CreateTilemapLayer(
                        layer.Floor == null ? gridGo.transform : floorRoots[layer.Floor],
                        layer.Name, layer.ZOrder, layer.Opacity, layer.SortingLayer, hasTileCollision);
                    PopulateTileLayer(tilemap, layer.Data, height, tilesetsByIndex);
                    if (hasTileCollision && HasTileCollision(tilemap))
                        flatWalls.Add(tilemap.GetComponent<TilemapCollider2D>());
                    if (layer.FloorSurface)
                    {
                        BakeFloorSupport(mapId, tilemap, floorSupport);
                        floorSurfaces.Add(tilemap);
                    }
                    waterSources.Add(tilemap);

                    var isTerrain = layer.Kind.Equals("terrain", StringComparison.OrdinalIgnoreCase);
                    if (terrainTilemap == null && isTerrain) terrainTilemap = tilemap;
                    if (isTerrain) ExtractTerrainCells(layer, height, terrainCells, project);

                    SpawnFloorEntities(layer.Floor, layer.Entities, $"{layer.Name}_Entities");
                }

                var navigatedFloor = dto.Floors.FirstOrDefault()?.Id;
                mapComponent.SetNavigationCostGrid(
                    NavigationCostGridBuilder.Build(
                        dto.Layers.Where(layer => layer.Floor == null || layer.Floor == navigatedFloor).ToList(),
                        tilesetsByIndex, objectsById,
                        (dto.Collisions ?? new List<MapCollisionDto>())
                        .Where(collision => collision.Floor == null || collision.Floor == navigatedFloor).ToList(),
                        width, height, tileSize));

                var swellDirection = WaterTilemapImporter.ParseSwellDirection(dto.Metadata?.SwellDirection);
                mapComponent.SetSwellDirection(swellDirection);
                var oceanProfileName = dto.Metadata?.OceanProfile;
                if (!string.IsNullOrEmpty(oceanProfileName) &&
                    !string.Equals(oceanProfileName, "default", StringComparison.OrdinalIgnoreCase))
                {
                    var oceanProfile = WaterTilemapImporter.LoadProfile(oceanProfileName, ctx);
                    if (oceanProfile.material.shader.name != WaterProfile.OceanShaderName)
                        throw new InvalidOperationException(
                            $"Map '{mapId}' oceanProfile '{oceanProfileName}' must use the '{WaterProfile.OceanShaderName}' shader.");
                    mapComponent.SetOceanProfile(oceanProfile);
                }
                WaterTilemapImporter.ImportAll(ctx, waterSources, tileSize, width, height, shorelineDistancePixels, drawnWater, swellDirection);

                var anchorsById = new Dictionary<string, VulcanusMapAnchor>(StringComparer.Ordinal);
                foreach (var floor in floorRoots.Keys.Prepend(null))
                {
                    SpawnFloorEntities(floor, dto.Entities.Where(entity => entity.Floor == floor).ToList(), "Entities");
                    var anchors = VulcanusMapTriggerImporter.SpawnAnchors(ContentRoot(floor),
                        (dto.Anchors ?? new List<AnchorDto>()).Where(anchor => anchor?.Floor == floor).ToList(), height, tileSize);
                    foreach (var (id, anchor) in anchors) anchorsById[id] = anchor;
                }
                foreach (var floor in floorRoots.Keys.Prepend(null))
                {
                    VulcanusMapTriggerImporter.SpawnTriggers(
                        ContentRoot(floor),
                        dto.LocationLinks,
                        (dto.Triggers ?? new List<MapTriggerDto>()).Where(trigger => trigger?.Floor == floor).ToList(),
                        anchorsById, height, tileSize, catalog);
                    VulcanusMapTriggerImporter.SpawnColliders(ContentRoot(floor),
                        (dto.Collisions ?? new List<MapCollisionDto>()).Where(collision => collision.Floor == floor).ToList(),
                        height, tileSize, flatWalls);
                }

                if (floorSurfaces.Count == 0)
                {
                    var support = CreateFloorSupport(mapRoot.transform);
                    var center = new Vector2(width * 0.5f, height * 0.5f) + MapManager.TileVisualOffset;
                    floorSupport.Add(CreateFloorBox(support, center, width, height));
                }
                var initiallyHidden = floorRoots.Values.Where(floor => !floor.gameObject.activeSelf).ToArray();
                foreach (var floor in initiallyHidden) floor.gameObject.SetActive(true);
                try { IndoorWallBake.Build(ctx, mapId, flatWalls); }
                finally { foreach (var floor in initiallyHidden) floor.gameObject.SetActive(false); }

                var overlayTilemap = CreateTilemapLayer(gridGo.transform, "Overlay", 999, DefaultOverlayAlpha);
                if (terrainTilemap == null)
                    terrainTilemap = CreateTilemapLayer(gridGo.transform, "Terrain", 0, 1f);

                mapComponent.SetTilemaps(terrainTilemap, null, null, null, overlayTilemap);
                mapComponent.SetFloorSurfaces(floorSurfaces.ToArray());
                mapComponent.SetFloorSupport(floorSupport.ToArray());
                mapComponent.SetTerrainCells(terrainCells.ToArray());
                mapComponent.SetGroundWeights(Array.Empty<VulcanusImportedMap.TerrainWeights>());
                mapComponent.SetPersistentEntities(persistentEntities.ToArray());
                mapComponent.SetPlacedObjects(placedObjects.ToArray());
                mapComponent.SetPlacedBuildings(Array.Empty<VulcanusImportedMap.PlacedBuilding>());
                mapComponent.SetStamps(Array.Empty<VulcanusImportedMap.PlacedStamp>());
                mapComponent.SetDrawnWater(drawnWater.Keys.ToArray(), drawnWater.Values.Select(DrawnWaterMask).ToArray());
                mapComponent.SetRoads(Array.Empty<VulcanusImportedMap.RoadPath>(), Array.Empty<VulcanusImportedMap.TerrainCell>());

                ctx.AddObjectToAsset("map", mapRoot);
                ctx.SetMainObject(mapRoot);
                ctx.AddObjectToAsset("locationData", BuildLocationData(mapId, mapName, dto.Metadata, ctx.assetPath));
            }
            catch
            {
                Object.DestroyImmediate(mapRoot);
                throw;
            }
        }

        /// <summary>A drawn water layer's mask, run-length encoded; empty for a layer without bodies.</summary>
        private static VulcanusImportedMap.DrawnWaterMask DrawnWaterMask(List<DrawnWaterBody> bodies)
        {
            var mask = bodies.FirstOrDefault()?.Mask;
            if (mask == null) return new VulcanusImportedMap.DrawnWaterMask { runs = Array.Empty<int>() };
            var runs = new List<int>();
            foreach (var value in mask.Values)
            {
                if (runs.Count > 0 && runs[^2] == value) runs[^1]++;
                else runs.AddRange(new[] { (int)value, 1 });
            }
            return new VulcanusImportedMap.DrawnWaterMask { width = mask.Width, height = mask.Height, runs = runs.ToArray() };
        }

        // ── Floors ────────────────────────────────────────────────────────────

        /// <summary>
        /// The roots of an interior map's floors by ID, each with its own grid for the floor's tilemaps. The first floor
        /// shows; arriving at an anchor on another floor shows that one instead.
        /// </summary>
        private static Dictionary<string, Transform> ImportFloors(Transform mapRoot, IndoorMapDto dto, string mapId)
        {
            var roots = new Dictionary<string, Transform>(StringComparer.Ordinal);
            if (dto.Floors.Count == 0) return roots;
            foreach (var floor in dto.Floors)
            {
                if (string.IsNullOrWhiteSpace(floor.Id) || string.IsNullOrWhiteSpace(floor.Name) || roots.ContainsKey(floor.Id))
                    throw new InvalidOperationException($"Map '{mapId}' needs a unique ID and a name for each floor.");
                var root = new GameObject(floor.Name);
                root.transform.SetParent(mapRoot, false);
                root.AddComponent<Grid>().cellSize = Vector3.one;
                root.AddComponent<MapFloor>().Configure(floor.Id);
                root.SetActive(roots.Count == 0);
                roots.Add(floor.Id, root.transform);
            }
            var named = dto.Layers.Select(layer => layer.Floor)
                .Concat(dto.Layers.SelectMany(layer => layer.Entities ?? new List<EntityInstanceDto>()).Select(entity => entity.Floor))
                .Concat(dto.Entities.Select(entity => entity.Floor))
                .Concat((dto.Anchors ?? new List<AnchorDto>()).Select(anchor => anchor.Floor))
                .Concat((dto.Triggers ?? new List<MapTriggerDto>()).Select(trigger => trigger.Floor))
                .Concat((dto.Collisions ?? new List<MapCollisionDto>()).Select(collision => collision.Floor));
            var unknown = named.FirstOrDefault(floor => floor != null && !roots.ContainsKey(floor));
            if (unknown != null)
                throw new InvalidOperationException($"Map '{mapId}' names floor '{unknown}', which is not one of its floors.");
            return roots;
        }

        // ── Roads ─────────────────────────────────────────────────────────────

        /// <summary>
        /// Converts outdoor road splines (tile coordinates, y down on disk) into Unity's north-up coordinates.
        /// </summary>
        private static VulcanusImportedMap.RoadPath[] ImportRoads(List<RoadPathDto> paths, string mapId, int height)
        {
            var roads = new List<VulcanusImportedMap.RoadPath>();
            foreach (var path in paths ?? new List<RoadPathDto>())
            {
                if (string.IsNullOrWhiteSpace(path.TerrainId))
                    throw new InvalidOperationException($"Map '{mapId}' has road '{path.Id}' without a terrainId.");
                if (path.Points.Count < 2 || !(path.Width > 0) ||
                    path.Points.Any(point => point == null || point.Count != 2 || !float.IsFinite(point[0]) || !float.IsFinite(point[1])))
                    throw new InvalidOperationException($"Map '{mapId}' has road '{path.Id}' without two or more finite points and a positive width.");
                roads.Add(new VulcanusImportedMap.RoadPath
                {
                    points = path.Points.Select(point => new Vector2(point[0], height - point[1])).ToArray(),
                    width = path.Width,
                    terrainId = path.TerrainId,
                    fadesIn = path.FadesIn,
                    fadesOut = path.FadesOut,
                    patchy = path.Patchy,
                });
            }
            return roads.ToArray();
        }

        // ── Relief ────────────────────────────────────────────────────────────

        /// <summary>Stores a baked island's levels, ramps and ladders, already in the 3D world's tile order.</summary>
        internal static void ImportRelief(VulcanusImportedMap map, MapReliefDto relief, string mapId, int width, int height)
        {
            var cells = width * height;
            if (relief.Slopes == null || relief.Slopes.Count != cells)
                throw new InvalidOperationException($"Map '{mapId}' needs relief slopes for all {cells} tiles.");
            var levels = TileLevels(relief.LevelCells, mapId, width, height);
            var slopes = new TileSlope[cells];
            for (var i = 0; i < cells; i++)
            {
                var slope = relief.Slopes[i];
                if (slope < 0 || slope > (int)TileSlope.RisesWest)
                    throw new InvalidOperationException($"Map '{mapId}' has unknown relief slope {slope} at tile {i % width},{i / width}.");
                slopes[i] = (TileSlope)slope;
            }
            var ladders = (relief.Ladders ?? throw new InvalidOperationException($"Map '{mapId}' needs a relief ladder list."))
                .Select(foot => new Vector2Int(foot.X, foot.Y)).ToArray();
            foreach (var foot in ladders)
                if (foot.x < 0 || foot.x >= width || foot.y < 0 || foot.y >= height - 1)
                    throw new InvalidOperationException($"Map '{mapId}' has a ladder at {foot.x},{foot.y} with no tile above it.");
            if (relief.Moisture != null && (relief.Moisture.Count != cells || relief.Moisture.Exists(value => !(value >= 0 && value <= 1))))
                throw new InvalidOperationException($"Map '{mapId}' needs one moisture value from 0 to 1 per tile.");
            map.SetRelief(levels, slopes, ladders, relief.Moisture?.ToArray(), relief.AtmosphereIds?.ToArray());
        }

        /// <summary>Each tile's level, from the south-west: the one most of its cells have, the lower on a tie.</summary>
        private static int[] TileLevels(LevelCellsDto levelCells, string mapId, int width, int height)
        {
            const int perTile = 4;
            var cellsWide = width * perTile;
            var cells = new int[cellsWide * height * perTile];
            var filled = 0;
            var rle = levelCells?.CellsPerTile == perTile ? levelCells.Rle : null;
            for (var i = 0; rle != null && i + 1 < rle.Count; i += 2)
                for (var run = 0; run < rle[i + 1] && filled <= cells.Length; run++, filled++)
                    if (filled < cells.Length) cells[filled] = rle[i];
            if (filled != cells.Length)
                throw new InvalidOperationException($"Map '{mapId}' needs relief level cells for all {width * height} tiles at {perTile}x{perTile} per tile.");
            var levels = new int[width * height];
            var own = new int[perTile * perTile];
            for (var tile = 0; tile < levels.Length; tile++)
            {
                var column = tile % width * perTile;
                var row = (height - 1 - tile / width) * perTile;
                for (var at = 0; at < own.Length; at++) own[at] = cells[(row + at / perTile) * cellsWide + column + at % perTile];
                levels[tile] = own.GroupBy(level => level).OrderByDescending(group => group.Count()).ThenBy(group => group.Key).First().Key;
            }
            return levels;
        }

        // ── Location data ─────────────────────────────────────────────────────

        private static void ImportMusic(AssetImportContext ctx, GameObject root, MapMetadataDto metadata, string mapId)
        {
            if (string.IsNullOrEmpty(metadata?.MusicCue))
            {
                if (!string.IsNullOrEmpty(metadata?.MusicPreset))
                    throw new InvalidOperationException($"Map '{mapId}' specifies musicPreset without a musicCue.");
                return;
            }
            if (string.IsNullOrWhiteSpace(metadata.MusicPreset))
                throw new InvalidOperationException($"Map '{mapId}' requires musicPreset for music cue '{metadata.MusicCue}'.");
            // Loaded by path, not through the DefinitionCatalog: the catalog is refreshed after imports, so a full reimport
            // could reach this map first. Whether the cue is enabled is checked at world catalog refresh.
            var cuePath = MusicCuePath(metadata.MusicCue);
            VulcanusImportHelpers.AddDependency(ctx, cuePath);
            var cue = AssetDatabase.LoadAssetAtPath<MusicCue>(cuePath);
            if (!cue) throw new InvalidOperationException($"Map '{mapId}' references missing music cue '{metadata.MusicCue}' ({cuePath}).");
            cue.RequireValidConfiguration();
            if (cue.presets.All(preset => preset.id != metadata.MusicPreset))
                throw new InvalidOperationException($"Map '{mapId}' references unknown music preset '{metadata.MusicPreset}' on '{cue.Id}'.");
            var environment = root.AddComponent<MusicEnvironment>();
            environment.cue = cue;
            environment.preset = metadata.MusicPreset;
        }

        internal static string MusicCuePath(string cueId) => "Assets/Content/Music/" + cueId.Replace(':', '/') + "/cue.apollocue";

        private static LocationData BuildLocationData(string mapId, string mapName, MapMetadataDto metadata, string mapAssetPath)
        {
            var locationData = ScriptableObject.CreateInstance<LocationData>();
            locationData.name = "LocationData_" + mapId;
            locationData.SetId(mapId);
            locationData.label = mapName;

            if (metadata?.Extra != null)
            {
                foreach (var (key, token) in metadata.Extra)
                    VulcanusImportHelpers.TryApplyPropertyToObject(locationData, key, token);
            }

            // Source metadata can configure gameplay, but identity and scene routing are importer-owned.
            locationData.SetId(mapId);
            locationData.scenePath = VulcanusMapScenePostprocessor.GetScenePath(mapAssetPath);
            return locationData;
        }

        // ── Terrain extraction ────────────────────────────────────────────────

        private static void ExtractTerrainCells(
            LayerDto layer,
            int mapHeight,
            List<VulcanusImportedMap.TerrainCell> terrainCells,
            VulcanusProject project)
        {
            if (layer.TerrainData == null) return;

            var palette = layer.TerrainPalette?.ToArray() ?? Array.Empty<string>();
            for (var y = 0; y < layer.TerrainData.Count; y++)
            {
                var row = layer.TerrainData[y] as JArray;
                if (row == null) continue;

                for (var x = 0; x < row.Count; x++)
                {
                    var terrainId = ResolveTerrainId(row[x], palette);
                    if (string.IsNullOrEmpty(terrainId)) continue;

                    terrainCells.Add(new VulcanusImportedMap.TerrainCell
                    {
                        x = x,
                        y = mapHeight - 1 - y,
                        terrainId = terrainId,
                        terrainType = VulcanusImportHelpers.MapTerrainIdToTerrainType(terrainId)
                    });
                }
            }
        }

        private static bool HasTerrain(LayerDto layer) =>
            layer.TerrainData?.Children<JArray>().Any(row => row.Any(cell => cell.Type != JTokenType.Null)) == true;

        /// <summary>
        /// Adds each tile's main terrain, the one covering most of its cells, to the terrain cells, leaving out tiles no
        /// terrain covers, and returns each terrain's cell weights with rows from the south-west corner.
        /// </summary>
        internal static VulcanusImportedMap.TerrainWeights[] ExtractGround(GroundWeightsDto ground, string mapId, int width, int height,
            List<VulcanusImportedMap.TerrainCell> terrainCells)
        {
            const int cells = GroundMaterialMap.CellsPerTile;
            var weights = ReadGroundWeights(ground, mapId, width, height);
            var totals = new int[weights.Length];
            for (var tile = 0; tile < width * height; tile++)
            {
                int tileX = tile % width, tileY = tile / width;
                var main = -1;
                for (var material = 0; material < weights.Length; material++)
                {
                    totals[material] = 0;
                    for (var cy = 0; cy < cells; cy++)
                    for (var cx = 0; cx < cells; cx++)
                        totals[material] += weights[material][(tileY * cells + cy) * width * cells + tileX * cells + cx];
                    if (totals[material] > (main < 0 ? 0 : totals[main])) main = material;
                }
                if (main < 0) continue;
                var terrainId = ground.Materials[main].TerrainId;
                terrainCells.Add(new VulcanusImportedMap.TerrainCell
                {
                    x = tileX,
                    y = height - 1 - tileY,
                    terrainId = terrainId,
                    terrainType = VulcanusImportHelpers.MapTerrainIdToTerrainType(terrainId),
                });
            }

            int cellsWide = width * cells, cellsHigh = height * cells;
            return weights.Select((decoded, material) =>
            {
                var flipped = new byte[decoded.Length];
                for (var row = 0; row < cellsHigh; row++)
                    Array.Copy(decoded, row * cellsWide, flipped, (cellsHigh - 1 - row) * cellsWide, cellsWide);
                return new VulcanusImportedMap.TerrainWeights { terrainId = ground.Materials[material].TerrainId, weights = flipped };
            }).ToArray();
        }

        /// <summary>
        /// Decodes each terrain's cell weights, row-major from the top-left, refusing weights that do not cover the map, do
        /// not add up to 255 or 0 per cell, or blend more than two terrains in a cell.
        /// </summary>
        internal static byte[][] ReadGroundWeights(GroundWeightsDto ground, string mapId, int width, int height)
        {
            if (ground.Width != width || ground.Height != height)
                throw new InvalidOperationException(
                    $"Map '{mapId}' has ground weights for {ground.Width}x{ground.Height} tiles, not {width}x{height}.");
            const int cells = GroundMaterialMap.CellsPerTile;
            if (ground.CellsPerTile != cells)
                throw new InvalidOperationException(
                    $"Map '{mapId}' has ground weights at {ground.CellsPerTile} cells per tile, not {cells}.");
            int cellsWide = width * cells, cellCount = cellsWide * height * cells;
            var weights = new byte[ground.Materials.Count][];
            for (var material = 0; material < weights.Length; material++)
            {
                var entry = ground.Materials[material];
                if (string.IsNullOrEmpty(entry.TerrainId) || ground.Materials.Take(material).Any(other => other.TerrainId == entry.TerrainId))
                    throw new InvalidOperationException($"Map '{mapId}' lists ground weights for terrain '{entry.TerrainId}' more than once or unnamed.");
                var decoded = weights[material] = new byte[cellCount];
                var filled = 0;
                for (var i = 0; i + 1 < entry.Rle.Count; i += 2)
                {
                    int value = entry.Rle[i], run = entry.Rle[i + 1];
                    if (value is < 0 or > 255 || run < 1 || filled + run > decoded.Length)
                        throw new InvalidOperationException($"Map '{mapId}' has malformed ground weights for terrain '{entry.TerrainId}'.");
                    for (var j = 0; j < run; j++) decoded[filled++] = (byte)value;
                }
                if (entry.Rle.Count % 2 != 0 || filled != decoded.Length)
                    throw new InvalidOperationException(
                        $"Map '{mapId}' has {filled} ground weights for terrain '{entry.TerrainId}', not {decoded.Length}.");
            }
            for (var index = 0; index < cellCount; index++)
            {
                int sum = 0, blended = 0;
                foreach (var decoded in weights)
                {
                    sum += decoded[index];
                    if (decoded[index] > 0) blended++;
                }
                if (sum != 0 && sum != 255)
                    throw new InvalidOperationException(
                        $"Map '{mapId}' has ground weights adding up to {sum} at cell {index % cellsWide},{index / cellsWide}.");
                if (blended > 2)
                    throw new InvalidOperationException(
                        $"Map '{mapId}' blends {blended} terrains at cell {index % cellsWide},{index / cellsWide}; a cell blends at most two.");
            }
            return weights;
        }

        private static string ResolveTerrainId(JToken token, string[] palette)
        {
            if (token == null || token.Type == JTokenType.Null) return null;
            if (token.Type == JTokenType.String) return token.Value<string>();
            if (!VulcanusImportHelpers.TryReadInt(token, out var index) || index < 0 || index >= palette.Length)
                return null;
            return palette[index];
        }

        // ── Tile layer population ─────────────────────────────────────────────

        private static void PopulateTileLayer(
            Tilemap tilemap,
            JToken dataToken,
            int mapHeight,
            IList<VulcanusTilesetAsset> tilesetsByIndex)
        {
            if (dataToken is JArray rows)
            {
                for (var y = 0; y < rows.Count; y++)
                {
                    var row = rows[y] as JArray;
                    if (row == null) continue;

                    for (var x = 0; x < row.Count; x++)
                    {
                        if (!VulcanusImportHelpers.TryReadInt(row[x], out var encodedTile)) continue;
                        var tile = ResolveTile(encodedTile, tilesetsByIndex);
                        if (tile != null)
                            tilemap.SetTile(new Vector3Int(x, mapHeight - 1 - y, 0), tile);
                    }
                }

                return;
            }

            if (dataToken is not JObject sparse || sparse.Value<bool?>("sparse") != true) return;

            var entries = sparse["entries"] as JArray;
            if (entries == null) return;

            foreach (var entry in entries.OfType<JObject>())
            {
                if (!VulcanusImportHelpers.TryReadInt(entry["x"], out var x) ||
                    !VulcanusImportHelpers.TryReadInt(entry["y"], out var y) ||
                    !VulcanusImportHelpers.TryReadInt(entry["v"], out var encodedTile))
                    continue;

                var tile = ResolveTile(encodedTile, tilesetsByIndex);
                if (tile != null)
                    tilemap.SetTile(new Vector3Int(x, mapHeight - 1 - y, 0), tile);
            }
        }

        private static VulcanusTile ResolveTile(int encodedTile, IList<VulcanusTilesetAsset> tilesetsByIndex)
        {
            if (encodedTile < 0) return null;
            var tilesetIndex = encodedTile >> 16;
            var tileIndex = encodedTile & 0xFFFF;
            if (tilesetIndex >= tilesetsByIndex.Count) return null;
            var tileset = tilesetsByIndex[tilesetIndex];
            return tileset != null && tileset.TryGetTile(tileIndex, out var tile) ? tile : null;
        }

        // ── Entity spawning ───────────────────────────────────────────────────

        private static void SpawnEntities(
            Transform mapRoot,
            IReadOnlyList<EntityInstanceDto> entities,
            string groupName,
            int mapHeight,
            int tileSize,
            VulcanusWorldCatalog catalog,
            DefinitionCatalog spawnCatalog,
            AssetImportContext ctx,
            List<AuthoredSpawnPlacement> persistentEntities)
        {
            if (entities == null || entities.Count == 0) return;

            var group = new GameObject(groupName);
            group.transform.SetParent(mapRoot, false);

            foreach (var dto in entities)
                SpawnEntityInstance(group.transform, dto, mapHeight, tileSize, catalog, spawnCatalog, ctx, persistentEntities);
        }

        private static void SpawnEntityInstance(
            Transform parent,
            EntityInstanceDto dto,
            int mapHeight,
            int tileSize,
            VulcanusWorldCatalog catalog,
            DefinitionCatalog spawnCatalog,
            AssetImportContext ctx,
            List<AuthoredSpawnPlacement> persistentEntities)
        {
            var px = dto.Position != null && dto.Position.Count > 0 ? dto.Position[0] : 0f;
            var py = dto.Position != null && dto.Position.Count > 1 ? dto.Position[1] : 0f;

            var entityData = new VulcanusEntityInstanceData
            {
                id = !string.IsNullOrEmpty(dto.Id) ? dto.Id : Guid.NewGuid().ToString("N"),
                typeId = dto.TypeId ?? string.Empty,
                layerId = dto.LayerId ?? string.Empty,
                label = dto.Label ?? string.Empty,
                pixelPosition = new Vector2(px, py),
                rotationDegrees = dto.Rotation,
                propertiesJson = JsonConvert.SerializeObject(dto.Properties ?? new JObject())
            };

            var worldPos = VulcanusMapTriggerImporter.PixelToLocalPosition(px, py, mapHeight, tileSize);
            var worldRot = Quaternion.Euler(0f, 0f, -entityData.rotationDegrees);

            // Persistent type IDs resolve from the same catalog used after a restart.
            var spawnable = spawnCatalog.Get<SpawnedObject>(entityData.typeId);
            GameObject prefab = spawnable ? spawnable.gameObject : null;
            if (!prefab) catalog?.TryGetEntityPrefab(entityData.typeId, out prefab);

            if (prefab != null)
            {
                var persistent = prefab.GetComponent<SpawnedObject>();
                if (persistent && (spawnCatalog == null || !spawnCatalog.All<SpawnedObject>().Contains(persistent)))
                    throw new InvalidOperationException($"Persistent entity prefab '{prefab.name}' must be registered in DefinitionCatalog.");
                if (persistent && !prefab.activeSelf)
                    throw new InvalidOperationException($"Persistent entity prefab '{prefab.name}' needs an active root; its template parent supplies inactivity.");
                if (persistent && string.IsNullOrWhiteSpace(dto.Id))
                    throw new InvalidOperationException($"Persistent entity '{dto.TypeId}' needs an authored instance ID; random import IDs cannot be saved reliably.");
                if (persistent && persistentEntities.Any(p => p.id == dto.Id))
                    throw new InvalidOperationException($"Duplicate persistent entity ID '{dto.Id}' in this map.");
                var targetParent = parent;
                if (persistent)
                {
                    var templates = parent.Find("Persistent Templates");
                    if (!templates)
                    {
                        var holder = new GameObject("Persistent Templates");
                        holder.SetActive(false);
                        holder.transform.SetParent(parent, false);
                        templates = holder.transform;
                    }
                    targetParent = templates;
                }
                // Ensure the prefab itself is declared as a dependency so Unity doesn't strip
                // references when the instantiated object is embedded into the imported asset.
                VulcanusImportHelpers.AddDependency(ctx, AssetDatabase.GetAssetPath(prefab));
                var instance = (GameObject)PrefabUtility.InstantiatePrefab(prefab, targetParent);
                instance.name = $"{prefab.name}_{entityData.id}";
                instance.transform.localPosition = worldPos;
                instance.transform.localRotation = worldRot;
                VulcanusEntityInitializer.InitializeEntity(instance, entityData);
                instance.AddComponent<VulcanusMapEntity>().Configure(entityData.id);
                if (persistent)
                {
                    // JSON properties configure gameplay fields, never the shared prefab identity.
                    var serialized = new SerializedObject(instance.GetComponent<SpawnedObject>());
                    serialized.FindProperty("prefabId").stringValue = persistent.Id;
                    serialized.FindProperty("authoredId").stringValue = dto.Id;
                    serialized.ApplyModifiedPropertiesWithoutUndo();
                    persistentEntities.Add(new AuthoredSpawnPlacement { id = dto.Id, template = instance.GetComponent<SpawnedObject>() });
                }
                return;
            }

            var placeholder = new GameObject($"Unmapped_{entityData.typeId}_{entityData.id}");
            placeholder.transform.SetParent(parent, false);
            placeholder.transform.localPosition = worldPos;
            placeholder.transform.localRotation = worldRot;
            Debug.LogWarning(
                $"[VulcanusImporter] No prefab mapped for entity type '{entityData.typeId}' (id: {entityData.id}). Assign it in VulcanusWorldCatalog.");
        }

        // ── Building layer → baked buildings for the terrain ─────────────────

        /// <summary>Placed buildings with their baked exteriors, each at the tile its bake's origin stands on.</summary>
        private static IEnumerable<VulcanusImportedMap.PlacedBuilding> PlaceBuildings(AssetImportContext ctx,
            IReadOnlyList<BuildingInstanceDto> buildings, string projectAssetPath, int mapHeight)
        {
            if (buildings == null || buildings.Count == 0) yield break;
            var bakes = VulcanusImportHelpers.BuildBuildingBakeIndex(ctx.assetPath, projectAssetPath);
            foreach (var placed in buildings)
            {
                if (!bakes.TryGetValue(placed.BuildingId, out var path))
                    throw new InvalidOperationException(
                        $"Building '{placed.Id}' places '{placed.BuildingId}', which has no baked exterior; save it in Vulcanus's building editor.");
                VulcanusImportHelpers.AddDependency(ctx, path);
                var building = AssetDatabase.LoadAssetAtPath<BakedBuilding>(path);
                if (!building)
                    throw new InvalidOperationException($"The baked exterior '{path}' has not imported successfully.");
                yield return new VulcanusImportedMap.PlacedBuilding
                {
                    instanceId = placed.Id,
                    // Vulcanus counts rows down from the north; the bake's origin lies its north rows south of the footprint's top.
                    origin = new Vector2Int(placed.X, mapHeight - placed.Y - building.NorthRows),
                    building = building,
                };
            }
        }

        // Vulcanus bakes a map into its project's maps/baked/<map file>/, whichever folder the map lies in.
        private static string BakeFolder(string mapAssetPath)
        {
            var project = VulcanusImportHelpers.FindProjectAssetPath(mapAssetPath)
                ?? throw new InvalidOperationException($"Map '{mapAssetPath}' needs its Vulcanus project for its bakes.");
            return $"{Path.GetDirectoryName(project)!.Replace('\\', '/')}/maps/baked/{Path.GetFileNameWithoutExtension(mapAssetPath)}";
        }

        /// <summary>The map's rock, which Vulcanus bakes into <c>rock.vrock</c> when it saves the map.</summary>
        private static BakedRock LoadRock(AssetImportContext ctx, string mapId)
        {
            var path = $"{BakeFolder(ctx.assetPath)}/rock.vrock";
            if (!File.Exists(VulcanusImportHelpers.ToAbsolutePath(path)))
                throw new InvalidOperationException($"Map '{mapId}' has rock but no rock bake at '{path}'; save the map in Vulcanus.");
            VulcanusImportHelpers.AddDependency(ctx, path);
            var rock = AssetDatabase.LoadAssetAtPath<BakedRock>(path);
            if (!rock) throw new InvalidOperationException($"The rock bake '{path}' has not imported successfully.");
            if (rock.MapId != mapId)
                throw new InvalidOperationException($"The rock bake '{path}' is map '{rock.MapId}'s, not '{mapId}'s.");
            return rock;
        }

        /// <summary>
        /// The map's cliffs, which Vulcanus bakes into <c>cliffs.vcliff</c> when it saves the map. A map with ground above its lowest land, and more than one level, has cliffs, so it needs the bake.
        /// </summary>
        private static BakedCliffs LoadCliffs(AssetImportContext ctx, string mapId, IReadOnlyList<int> levels)
        {
            var path = $"{BakeFolder(ctx.assetPath)}/cliffs.vcliff";
            if (!File.Exists(VulcanusImportHelpers.ToAbsolutePath(path)))
            {
                // Saving the map again writes it, so the map imports then.
                ctx.DependsOnSourceAsset(path);
                if (levels.Any(level => level > 0) && levels.Distinct().Count() > 1)
                    throw new InvalidOperationException($"Map '{mapId}' has cliffs but no cliff bake at '{path}'; save the map in Vulcanus.");
                return null;
            }
            VulcanusImportHelpers.AddDependency(ctx, path);
            var cliffs = AssetDatabase.LoadAssetAtPath<BakedCliffs>(path);
            if (!cliffs) throw new InvalidOperationException($"The cliff bake '{path}' has not imported successfully.");
            if (cliffs.MapId != mapId)
                throw new InvalidOperationException($"The cliff bake '{path}' is map '{cliffs.MapId}'s, not '{mapId}'s.");
            return cliffs;
        }

        // ── Stamp layer → tileset pixels painted on the ground ───────────────

        /// <summary>Stamps as pixel rectangles of their tilesets' sheets, each from the map tile under its south-west tile.</summary>
        private static IEnumerable<VulcanusImportedMap.PlacedStamp> PlaceStamps(AssetImportContext ctx,
            IReadOnlyList<StampInstanceDto> stamps, IReadOnlyDictionary<string, string> tilesetPaths,
            string mapId, int mapWidth, int mapHeight, int tileSize)
        {
            if (stamps == null || stamps.Count == 0) yield break;
            foreach (var stamp in stamps)
            {
                if (!tilesetPaths.TryGetValue(stamp.TilesetId, out var path))
                    throw new InvalidOperationException($"Stamp '{stamp.Id}' of map '{mapId}' uses missing tileset '{stamp.TilesetId}'.");
                VulcanusImportHelpers.AddDependency(ctx, path);
                var tileset = AssetDatabase.LoadAssetAtPath<VulcanusTilesetAsset>(path);
                if (!tileset)
                    throw new InvalidOperationException($"Tileset '{stamp.TilesetId}' at '{path}' has not imported successfully.");
                if (tileset.TileSize != tileSize)
                    throw new InvalidOperationException(
                        $"Stamp '{stamp.Id}' of map '{mapId}' uses tileset '{stamp.TilesetId}' with {tileset.TileSize}-pixel tiles; the map's are {tileSize}.");
                var sheet = tileset.SpriteSheet;
                if (stamp.Width < 1 || stamp.Height < 1 || stamp.TileX < 0 || stamp.TileY < 0
                    || stamp.TileX + stamp.Width > tileset.Columns || (stamp.TileY + stamp.Height) * tileSize > sheet.height)
                    throw new InvalidOperationException($"Stamp '{stamp.Id}' of map '{mapId}' reaches past tileset '{stamp.TilesetId}'.");
                if (stamp.X < 0 || stamp.Y < 0 || stamp.X + stamp.Width > mapWidth || stamp.Y + stamp.Height > mapHeight)
                    throw new InvalidOperationException($"Stamp '{stamp.Id}' of map '{mapId}' lies partly off the map.");
                // Vulcanus counts rows down from the top; the sheet's pixels and the map's tiles count up.
                yield return new VulcanusImportedMap.PlacedStamp
                {
                    instanceId = stamp.Id,
                    sheet = sheet,
                    pixels = new RectInt(stamp.TileX * tileSize, sheet.height - (stamp.TileY + stamp.Height) * tileSize,
                        stamp.Width * tileSize, stamp.Height * tileSize),
                    tile = new Vector2Int(stamp.X, mapHeight - stamp.Y - stamp.Height),
                };
            }
        }

        // ── Objects layer → baked sprite GameObjects ─────────────────────────

        private static void SpawnObjects(
            Transform mapRoot,
            IReadOnlyList<MapObjectInstanceDto> instances,
            string groupName,
            int sortingOrder,
            int mapHeight,
            int tileSize,
            IReadOnlyDictionary<string, VulcanusObjectAsset> objectsById,
            List<VulcanusImportedMap.PlacedObject> placedObjects,
            List<Collider2D> flatWalls)
        {
            if (instances == null || instances.Count == 0) return;

            var group = new GameObject(groupName);
            group.transform.SetParent(mapRoot, false);

            foreach (var inst in instances)
            {
                var placed = objectsById[inst.ObjectId];
                var instance = Object.Instantiate(placed.Prefab, group.transform);
                instance.name = $"{placed.ObjectId}_{inst.Id}";
                // The object's bottom-centre, lined up with the drawn tiles like every pixel-placed item.
                instance.transform.localPosition = VulcanusMapTriggerImporter.PixelToLocalPosition(
                    inst.X + placed.WidthTiles * 0.5f * tileSize, inst.Y + placed.HeightTiles * tileSize, mapHeight, tileSize);
                ApplyObjectSorting(instance, sortingOrder);
                if (flatWalls != null)
                    flatWalls.AddRange(instance.GetComponentsInChildren<Collider2D>(true).Where(collider => !collider.isTrigger));
                placedObjects.Add(new VulcanusImportedMap.PlacedObject
                {
                    objectId = inst.ObjectId, position = instance.transform.localPosition, asset = placed,
                });
            }
        }

        private static void ApplyObjectSorting(GameObject go, int sortingOrder)
        {
            foreach (var renderer in go.GetComponentsInChildren<SpriteRenderer>(true))
            {
                renderer.sortingLayerName = "Objects";
                renderer.sortingOrder = sortingOrder;
                renderer.spriteSortPoint = SpriteSortPoint.Pivot;
            }

            foreach (var sortingGroup in go.GetComponentsInChildren<SortingGroup>(true))
            {
                sortingGroup.sortingLayerName = "Objects";
                sortingGroup.sortingOrder = sortingOrder;
            }
        }

        private static GameObject CreateFloorSupport(Transform parent)
        {
            int obstacles = LayerMask.NameToLayer("Obstacles");
            if (obstacles < 0) throw new InvalidOperationException("Flat floor support requires the Obstacles layer.");
            var support = new GameObject("Floor support") { layer = obstacles };
            support.transform.SetParent(parent, false);
            return support;
        }

        private static BoxCollider CreateFloorBox(GameObject support, Vector3 center, int width, int height)
        {
            const float thickness = 0.25f;
            center.z += thickness * 0.5f;
            var floor = support.AddComponent<BoxCollider>();
            floor.center = center;
            floor.size = new Vector3(width, height, thickness);
            return floor;
        }

        private static void BakeFloorSupport(string mapId, Tilemap tilemap, List<BoxCollider> floorSupport)
        {
            var support = CreateFloorSupport(tilemap.transform);
            var bounds = tilemap.cellBounds;
            int startCount = floorSupport.Count;
            for (int y = bounds.yMin; y < bounds.yMax; y++)
            for (int x = bounds.xMin; x < bounds.xMax;)
            {
                var cell = new Vector3Int(x, y, 0);
                if (!tilemap.HasTile(cell))
                {
                    x++;
                    continue;
                }

                int end = x + 1;
                while (end < bounds.xMax && tilemap.HasTile(new Vector3Int(end, y, 0))) end++;
                var center = tilemap.GetCellCenterLocal(cell) + (Vector3)MapManager.TileVisualOffset;
                center.x += (end - x - 1) * 0.5f;
                floorSupport.Add(CreateFloorBox(support, center, end - x, 1));
                x = end;
            }
            if (floorSupport.Count == startCount)
                throw new InvalidOperationException($"Map '{mapId}' has no populated tiles in floor surface layer '{tilemap.name}'.");
        }

        private static bool HasTileCollision(Tilemap tilemap)
        {
            foreach (var cell in tilemap.cellBounds.allPositionsWithin)
                if (tilemap.GetColliderType(cell) != UnityEngine.Tilemaps.Tile.ColliderType.None) return true;
            return false;
        }

        private static Tilemap CreateTilemapLayer(Transform parent, string layerName, int sortingOrder, float opacity, string sortingLayerHint = null, bool addCollider = false)
        {
            var go = new GameObject(layerName);
            go.transform.SetParent(parent, false);

            var tilemap = go.AddComponent<Tilemap>();
            tilemap.color = new Color(1f, 1f, 1f, Mathf.Clamp01(opacity));

            var renderer = go.AddComponent<TilemapRenderer>();
            var isYSorted = string.Equals(sortingLayerHint, "Objects", StringComparison.OrdinalIgnoreCase);
            renderer.sortOrder = isYSorted ? TilemapRenderer.SortOrder.BottomLeft : TilemapRenderer.SortOrder.TopLeft;
            renderer.sortingOrder = sortingOrder;

            if (addCollider)
            {
                var tilemapCollider = go.AddComponent<TilemapCollider2D>();
                // No clue why, but we have to offset by 0.5y
                tilemapCollider.offset = new Vector2(0f, -0.5f);
            }

            return tilemap;
        }
    }
}
