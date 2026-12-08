using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Character;
using Core.Events;
using Core.Game;
using Core.Items;
using Core.Location;
using Core.World;
using Core.Tile.Vulcanus;
using JetBrains.Annotations;
using MoreMountains.Tools;
using Plants;
using Tools;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Tilemaps;
using VContainer;
using VContainer.Unity;

namespace Core.Tile
{
    public class MapManager : GameManager,
        IEventListener<SowPlantEvent>, IEventListener<FarmlandDriedEvent>
    {
        [Inject] private IObjectResolver _resolver;
        [Inject] private GameState _gameState;

        [Inject] private PlantManager _plantManager;
        [Inject] private LocationContext _locationContext;

        [SerializeField] private TerrainData[] tileDataTypes;
        [SerializeField] RuleTile plowedFarmlandTile;
        [SerializeField] RuleTile irrigatedFarmlandTile;

        private const float InteractionDistance = 0.55f;
        private const string FarmlandObjectPrefix = "farmland:";

        private VulcanusImportedMap _currentMap;
        public VulcanusImportedMap CurrentMap => _currentMap;
        private Tilemap _terrainTilemap;
        private Tilemap _plowedTilemap;
        private Tilemap _irrigatedTilemap;

        // A generated location supplies its tiles as maps instead of an imported map's tilemaps, and paints farmland
        // into its ground instead of tilemaps.
        private GeneratedLocation _generated;
        private WorldMaps _generatedMaps;
        private GroundMaterialMap _generatedMaterials;

        private GameObject _plantParentGameObject;
        private Dictionary<TerrainType, TerrainData> _terrainDataByType;
        private Dictionary<Vector2Int, TileData> _tileDataCache;
        private readonly List<Collider2D> _occupancyColliders = new();

        public Bounds CurrentBounds
        {
            get
            {
                if (_generatedMaps != null)
                    return new Bounds(new Vector3(_generatedMaps.Width, _generatedMaps.Height) * 0.5f,
                        new Vector3(_generatedMaps.Width, _generatedMaps.Height));

                // Tilemap.cellBounds max is already exclusive, so CellToWorld(max) gives us the
                // outer map edge directly.
                if (_terrainTilemap != null && _terrainTilemap.cellBounds.size.x > 0 && _terrainTilemap.cellBounds.size.y > 0)
                {
                    var cellBounds = _terrainTilemap.cellBounds;

                    var worldMin = _terrainTilemap.CellToWorld(new Vector3Int(cellBounds.xMin, cellBounds.yMin, 0));
                    var worldMax = _terrainTilemap.CellToWorld(new Vector3Int(cellBounds.xMax, cellBounds.yMax, 0));

                    var min = Vector3.Min(worldMin, worldMax);
                    var max = Vector3.Max(worldMin, worldMax);
                    min.z = 0f;
                    max.z = 0f;

                    return new Bounds((min + max) * 0.5f, max - min);
                }

                // Object-only rooms can have an empty terrain layer but still have authored map dimensions.
                if (_currentMap != null)
                {
                    var width = Mathf.Max(1, _currentMap.Width);
                    var height = Mathf.Max(1, _currentMap.Height);
                    var min = _currentMap.transform.position;
                    var max = min + new Vector3(width, height, 0f);
                    return new Bounds((min + max) * 0.5f, max - min);
                }

                return new Bounds(Vector3.zero, Vector3.zero);
            }
        }

        // TODO: Rework
        public Dictionary<Vector2Int, PlaceableItem> Items = new();
        public Tilemap OverlayTilemap { get; private set; }

        /// <summary>On ground with heights, one overlay tilemap per level, raised to it.</summary>
        private readonly List<Tilemap> _levelOverlays = new();

        /// <summary>
        /// The overlay tilemap a tile's marks go on. On a generated location's ground, which has heights, there is one per
        /// level, raised to it (and pulled a hair towards the camera, so it draws over the ground), so a mark lies on its
        /// tile's top, drawn with the world's sprite material; elsewhere it is the one <see cref="OverlayTilemap"/>.
        /// </summary>
        public Tilemap OverlayTilemapFor(Vector2Int coordinates)
        {
            if (_generatedMaps == null) return OverlayTilemap;
            var level = _generatedMaps.LevelAt(Mathf.Clamp(coordinates.x, 0, _generatedMaps.Width - 1),
                Mathf.Clamp(coordinates.y, 0, _generatedMaps.Height - 1));
            while (_levelOverlays.Count <= level)
            {
                const float pull = 0.05f;
                var overlay = EnsureTilemap(null, $"Overlay (level {_levelOverlays.Count})", 999, 0.5f, create: true);
                var overlayRenderer = overlay.GetComponent<TilemapRenderer>();
                overlayRenderer.sortingLayerName = "Above";
                // The 3D view draws the world's sprite material, which fades by dither.
                overlayRenderer.sharedMaterial = GroundSurface.Current.SpriteMaterial;
                // Height h shows h higher on screen; tiles are drawn half a tile below their cell.
                overlay.transform.localPosition = new Vector3(0, TileVisualOffset.y - pull, -_levelOverlays.Count - pull);
                _levelOverlays.Add(overlay);
            }

            return _levelOverlays[level];
        }

        #region Initialization

        protected override void OnAwake()
        {
            base.OnAwake();
            _terrainDataByType = tileDataTypes.ToDictionary(td => td.TerrainType, td => td);
            InitializePlantContainer();
        }

        private void InitializePlantContainer()
        {
            _plantParentGameObject = new GameObject("Plants")
            {
                transform = { parent = transform }
            };
            var sortingGroup = _plantParentGameObject.AddComponent<SortingGroup>();
            sortingGroup.sortingLayerName = "Foreground";
            sortingGroup.sortingOrder = 1;
        }

        protected override void OnEnable()
        {
            base.OnEnable();
            this.Subscribe<SowPlantEvent>();
            this.Subscribe<FarmlandDriedEvent>();
        }

        protected override void OnDisable()
        {
            base.OnDisable();
            this.Unsubscribe<SowPlantEvent>();
            this.Unsubscribe<FarmlandDriedEvent>();
        }

        #endregion

        #region Tile Queries

        [CanBeNull]
        public TileData GetTileDataBelowCharacter(GameCharacter character)
        {
            return GetTileDataAtCoordinates(GetCurrentTileCoordinates(character));
        }

        [CanBeNull]
        public TileData GetTileDataInDirectionOfCharacter(GameCharacter character, Vector2 direction)
        {
            // Tile tools address neighbours of the standing cell, regardless of sub-cell position.
            var origin = GetCurrentTileCoordinates(character);
            var target = origin + Vector2Int.RoundToInt(direction);
            return GetTileDataAtCoordinates(target);
        }

        [CanBeNull]
        public TileData GetTileDataAtCoordinates(Vector2Int coordinates)
        {
            return _tileDataCache?.GetValueOrDefault(coordinates);
        }

        public TileData GetTileDataAtWorldPosition(Vector2 worldPosition)
        {
            if (_terrainTilemap == null && _generatedMaps == null) return null;
            return GetTileDataAtCoordinates(WorldToTileCoordinates(worldPosition));
        }

        public List<TileData> GetTileDataAround(GameCharacter character, Vector2Int[] relativeTiles)
        {
            var currentCoordinates = GetCurrentTileCoordinates(character);
            return relativeTiles
                .Select(offset => GetTileDataAtCoordinates(currentCoordinates + offset))
                .Where(tile => tile != null)
                .ToList();
        }

        public List<TileData> GetTileDataForTerrainType(TerrainType terrainType)
        {
            return _tileDataCache.Values
                .Where(td => td.TerrainData.TerrainType == terrainType)
                .ToList();
        }

        /// <summary>Checks solid obstacles and crops, excluding sensors and the character performing the action.</summary>
        public bool IsTileOccupied(TileData tileData, GameCharacter actingCharacter = null)
        {
            if (tileData == null) return true;

            // A character's sensor can reach neighbouring cells without occupying them.
            var filter = new ContactFilter2D { useTriggers = false };
            filter.SetLayerMask(Physics2D.DefaultRaycastLayers);
            Physics2D.OverlapBox(tileData.WorldPosition, Vector2.one, 0f, filter, _occupancyColliders);
            foreach (var collider in _occupancyColliders)
                if (!actingCharacter || !collider.transform.IsChildOf(actingCharacter.transform))
                    return true;

            if (_plantManager.HasPlantAtCurrentMap(tileData.Coordinates))
                return true;

            // TODO: Also check for other items placed on the tile...
            return false;
        }

        public bool IsTileAtCoordinatesOccupied(Vector2Int coordinates)
        {
            return IsTileOccupied(GetTileDataAtCoordinates(coordinates));
        }

        public bool IsTileWithinRadius(TileData sourceTile, TileData targetTile, int radius)
        {
            return Vector2Int.Distance(sourceTile.Coordinates, targetTile.Coordinates) <= radius;
        }

        public bool IsTileWithinRadiusOfCharacter(GameCharacter character, TileData targetTile, int radius)
        {
            return IsTileWithinRadius(character.Tiles.Current, targetTile, radius);
        }

        #endregion

        #region Coordinate Conversions

        public Vector2Int WorldToTileCoordinates(Vector2 worldPosition)
        {
            // Generated cells use the same unit grid as imported maps, anchored at the world origin.
            if (_generatedMaps != null) return Vector2Int.FloorToInt(worldPosition);
            if (!_terrainTilemap) throw new InvalidOperationException("Tile queries require an initialized location map.");
            var cell = _terrainTilemap.WorldToCell(worldPosition);
            return new Vector2Int(cell.x, cell.y);
        }

        /// <summary>World position of a tile's logical centre; the inverse of <see cref="WorldToTileCoordinates"/>.</summary>
        public Vector2 TileToWorldCenter(Vector2Int coordinates) => GetWorldPositionFromTileCoordinates(coordinates);

        /// <summary>
        /// Imported tile sprites have a top-centre pivot, so a cell's sprite is drawn half a cell below its logical
        /// cell (the importer's tilemap collider carries the same offset). Anything that must line up with what the
        /// player sees, such as walking to the middle of a tile, uses the visual conversions below.
        /// </summary>
        public static readonly Vector2 TileVisualOffset = new(0f, -0.5f);

        /// <summary>The tile whose drawn sprite contains this world position.</summary>
        public Vector2Int WorldToVisualTile(Vector2 worldPosition) => WorldToTileCoordinates(worldPosition - TileVisualOffset);

        /// <summary>World position of the middle of a tile's drawn sprite.</summary>
        public Vector2 TileToVisualCenter(Vector2Int coordinates) => TileToWorldCenter(coordinates) + TileVisualOffset;

        public Vector2Int GetCurrentTileCoordinates(GameCharacter character) =>
            WorldToTileCoordinates(character.ToolInteractionAnchor.position);

        public Vector2Int GetInteractionOriginTile(GameCharacter character) =>
            GetInteractionOriginTile(character.ToolInteractionAnchor.position, character.Orientation.FacingDirection);

        public Vector2Int GetInteractionOriginTile(Vector2 anchor, Vector2 facing) =>
            WorldToTileCoordinates(anchor + facing * InteractionDistance);

        public Vector2Int GetTileCoordinatesInDirection(GameCharacter character, Vector2 direction)
        {
            var currentCoordinates = GetCurrentTileCoordinates(character);
            return currentCoordinates + new Vector2Int((int)direction.x, (int)direction.y);
        }

        private Vector3 GetWorldPositionFromTileCoordinates(Vector2Int coordinates)
        {
            if (_generatedMaps != null) return new Vector3(coordinates.x + 0.5f, coordinates.y + 0.5f, 0f);
            var cellPosition = new Vector3Int(coordinates.x, coordinates.y, 0);
            return _terrainTilemap.GetCellCenterWorld(cellPosition);
        }

        public bool TryGetAnchor(string anchorId, out VulcanusMapAnchor anchor)
        {
            anchor = null;
            if (string.IsNullOrWhiteSpace(anchorId))
                return false;

            // Anchors on a hidden floor count too; arriving there shows their floor.
            var anchors = FindObjectsByType<VulcanusMapAnchor>(FindObjectsInactive.Include, FindObjectsSortMode.None);
            anchor = Array.Find(anchors, candidate => candidate.AnchorId == anchorId);
            return anchor != null;
        }

        public bool TryPlaceCharacterAtEntry(GameCharacter character, string entryKey, Vector2 facingDirection)
        {
            if (character == null || !TryGetAnchor(entryKey, out var anchor))
                return false;

            PlaceAtAnchor(character, anchor, facingDirection);
            return true;
        }

        /// <summary>Places the character at the location's debug spawn point; false when the map authors none.</summary>
        public bool TryPlaceCharacterAtDebugSpawn(GameCharacter character, Vector2 facingDirection)
        {
            var anchors = Array.FindAll(FindObjectsByType<VulcanusMapAnchor>(FindObjectsInactive.Include, FindObjectsSortMode.None),
                candidate => Array.IndexOf(candidate.Tags, VulcanusMapAnchor.DebugSpawnPointTag) >= 0);
            if (anchors.Length == 0) return false;
            // Vulcanus keeps the tag unique per map, so several mean broken authored content.
            if (anchors.Length > 1)
                throw new InvalidOperationException($"The map has {anchors.Length} anchors tagged '{VulcanusMapAnchor.DebugSpawnPointTag}'; expected one.");
            PlaceAtAnchor(character, anchors[0], facingDirection);
            return true;
        }

        private static void PlaceAtAnchor(GameCharacter character, VulcanusMapAnchor anchor, Vector2 facingDirection)
        {
            MapFloor.ShowFloorOf(anchor);
            PlaceCharacterAt(character, anchor.transform.position,
                anchor.FacingDirection != Vector2.zero ? anchor.FacingDirection : facingDirection);
        }

        /// <summary>Puts the character at a world position facing a direction (down when none is given).</summary>
        public static void PlaceCharacterAt(GameCharacter character, Vector3 position, Vector2 facingDirection)
        {
            character.transform.position = position;
            character.Orientation.ForceDirection(facingDirection != Vector2.zero ? facingDirection : Vector2.down);
            character.Tiles.OnPlaced();
        }

        #endregion

        #region Tile Modifications

        public void PlowTile(TileData tile)
        {
            if (!tile.TryPlow()) return;
            ShowFarmland(tile.Coordinates, plowed: true, tile.FarmlandData.IsIrrigated);
            UpdateFarmlandState(tile.Coordinates, plowed: true);
        }

        public void UnplowTile(TileData tile)
        {
            if (!tile.IsFarmable) return;
            tile.FarmlandData?.Unplow();
            ShowFarmland(tile.Coordinates, plowed: false, irrigated: false);
            UpdateFarmlandState(tile.Coordinates, plowed: false, irrigated: false);
        }

        public void IrrigateTile(TileData tile)
        {
            if (!tile.IsFarmable || tile.FarmlandData is not { IsPlowed: true }) return;
            tile.TryWater();
            ShowFarmland(tile.Coordinates, plowed: true, irrigated: true);
            UpdateFarmlandState(tile.Coordinates, irrigated: true);
        }

        public void DryTile(TileData tile)
        {
            if (!tile.IsFarmable) return;
            tile.DryOut();
            ShowFarmland(tile.Coordinates, tile.FarmlandData is { IsPlowed: true }, irrigated: false);
            UpdateFarmlandState(tile.Coordinates, irrigated: false);
        }

        /// <summary>Shows a tile's farmland: painted into a generated location's ground, or on the farmland tilemaps.</summary>
        private void ShowFarmland(Vector2Int coordinates, bool plowed, bool irrigated)
        {
            if (_generated)
            {
                _generated.ShowFarmland(coordinates, plowed, irrigated);
                return;
            }

            _plowedTilemap?.SetTile(new Vector3Int(coordinates.x, coordinates.y, 0), plowed ? plowedFarmlandTile : null);
            _irrigatedTilemap?.SetTile(new Vector3Int(coordinates.x, coordinates.y, 0), irrigated ? irrigatedFarmlandTile : null);
        }

        private void UpdateFarmlandState(Vector2Int coords, bool? plowed = null, bool? irrigated = null)
        {
            var locationId = _locationContext.Location?.Id;
            if (locationId == null) return;

            var objectId = FarmlandObjectId(coords);
            if (!_gameState.World.TryGet<FarmlandState>(locationId, objectId, out var state))
                state = new FarmlandState();

            if (plowed.HasValue) state.plowed = plowed.Value;
            if (irrigated.HasValue) state.irrigated = irrigated.Value;

            if (!state.plowed && !state.irrigated)
                _gameState.World.Remove(locationId, objectId);
            else
                _gameState.World.Set(locationId, objectId, state);
        }

        internal static string FarmlandObjectId(Vector2Int coords) =>
            FarmlandObjectPrefix + coords.x.ToString(CultureInfo.InvariantCulture) + "," + coords.y.ToString(CultureInfo.InvariantCulture);

        internal static Vector2Int ParseFarmlandObjectId(string objectId)
        {
            if (!objectId.StartsWith(FarmlandObjectPrefix, StringComparison.Ordinal))
                throw new FormatException($"Invalid farmland object ID '{objectId}'.");

            var parts = objectId.Substring(FarmlandObjectPrefix.Length).Split(',');
            if (parts.Length != 2 ||
                !int.TryParse(parts[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out var x) ||
                !int.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out var y))
                throw new FormatException($"Invalid farmland object ID '{objectId}'.");

            return new Vector2Int(x, y);
        }

        #endregion

        #region Tool Effect Configuration

        public List<TileData> GetTilesFromEffectConfiguration(GameCharacter character, ToolEffectConfiguration config)
        {
            if (config?.AffectedTileOffsets == null)
                return new List<TileData>();

            var originCoordinates = character.Tiles.Coordinates;
            var facing = character.Orientation.FacingDirection;

            return config.AffectedTileOffsets
                .Select(offset => RotateOffset(offset, facing))
                .Select(rotated => GetTileDataAtCoordinates(originCoordinates + rotated))
                .Where(tile => tile != null)
                .ToList();
        }

        /// <summary>Rotates a tile offset based on cardinal facing direction (Vector2).</summary>
        private static Vector2Int RotateOffset(Vector2Int offset, Vector2 facing)
        {
            if (facing.x > 0.5f) return new Vector2Int(offset.y, -offset.x); // East
            if (facing.y < -0.5f) return new Vector2Int(-offset.x, -offset.y); // South
            if (facing.x < -0.5f) return new Vector2Int(-offset.y, offset.x); // West
            return offset; // North (default)
        }

        #endregion

        #region Map Initialization (event handlers)

        public void InitializeForLocation(LocationData location)
        {
            EnsureLocationMapInstance(location);
            InitializeMap();
        }

        public void OnEvent(SowPlantEvent sowPlantEvent)
        {
            if (sowPlantEvent.LocationId != _locationContext.Location?.Id) return;

            var tileData = GetTileDataAtCoordinates(sowPlantEvent.Position);
            if (tileData == null)
                throw new Exception($"Missing tile data for sowing plant at {sowPlantEvent.Position}");

            SpawnPlantInstance(sowPlantEvent.PlantId, sowPlantEvent.Position, tileData);
        }

        public void OnEvent(FarmlandDriedEvent e)
        {
            if (e.LocationId != _locationContext.Location?.Id) return;
            // WorldState also permits farmland records that do not identify a map cell.
            if (!e.ObjectId.StartsWith(FarmlandObjectPrefix, StringComparison.Ordinal)) return;
            var position = ParseFarmlandObjectId(e.ObjectId);
            // A prior callback may already have watered the tile for the new day.
            if (_gameState.World.TryGet<FarmlandState>(e.LocationId, e.ObjectId, out var state)
                && state.irrigated) return;
            var tile = GetTileDataAtCoordinates(position);
            if (tile == null) return;
            tile.DryOut();
            ShowFarmland(position, tile.FarmlandData is { IsPlowed: true }, irrigated: false);
        }

        private void InitializeMap()
        {
            if (!LoadTilemapReferences()) return;

            ClearPlants();
            Items.Clear();
            BuildTileDataCache();
            RestoreFarmlandState();
            RestorePlants();
        }

        private bool LoadTilemapReferences()
        {
            _levelOverlays.Clear();
            _generated = FindFirstObjectByType<GeneratedLocation>();
            _generatedMaps = _generated ? _generated.Maps : null;
            _generatedMaterials = _generated ? _generated.Materials : null;
            _currentMap = FindFirstObjectByType<VulcanusImportedMap>();
            if (_currentMap != null)
            {
                _terrainTilemap = _currentMap.TerrainTilemap;
                _plowedTilemap = _currentMap.PlowedTilemap;
                _irrigatedTilemap = _currentMap.IrrigatedTilemap;
                OverlayTilemap = _currentMap.OverlayTilemap;
            }
            else
            {
                var grid = FindFirstObjectByType<Grid>();
                var mapRoot = grid != null ? grid.transform.parent : null;
                if (mapRoot == null)
                {
                    Debug.LogWarning("[MapManager] No imported map found in scene.");
                    return false;
                }

                _terrainTilemap = FindTilemap(mapRoot, "Terrain");
                _plowedTilemap = FindTilemap(mapRoot, "FarmLand_Plowed");
                _irrigatedTilemap = FindTilemap(mapRoot, "FarmLand_Irrigated");
                OverlayTilemap = FindTilemap(mapRoot, "Overlay");
            }

            if (!_generated)
            {
                _plowedTilemap = EnsureTilemap(_plowedTilemap, "FarmLand_Plowed", 10, 0.5f);
                _irrigatedTilemap = EnsureTilemap(_irrigatedTilemap, "FarmLand_Irrigated", 11, 0.5f);
            }
            OverlayTilemap = EnsureTilemap(OverlayTilemap, "Overlay", 999, 0.5f);
            OverlayTilemap.GetComponent<TilemapRenderer>().sortingLayerName = "Above";

            if (_terrainTilemap == null && _generatedMaps == null)
            {
                Debug.LogWarning("[MapManager] Missing Terrain tilemap in imported map.");
                return false;
            }

            return true;
        }

        private static Tilemap FindTilemap(Transform parent, string name)
        {
            return parent?.MMFindDeepChildDepthFirst(name)?.GetComponent<Tilemap>();
        }

        private Tilemap EnsureTilemap(Tilemap tilemap, string tilemapName, int sortOrder, float alpha, bool create = false)
        {
            if (tilemap != null)
                return tilemap;

            var grid = FindFirstObjectByType<Grid>();
            if (grid == null)
                return null;

            var existing = create ? null : FindTilemap(grid.transform.parent, tilemapName);
            if (existing != null)
                return existing;

            var tilemapObject = new GameObject(tilemapName);
            tilemapObject.transform.SetParent(grid.transform, false);
            // Keep overlay tilemaps aligned with the grid origin. Visual offset is handled at the Grid level.
            tilemapObject.transform.localPosition = Vector3.zero;

            var createdTilemap = tilemapObject.AddComponent<Tilemap>();
            createdTilemap.color = new Color(1f, 1f, 1f, alpha);

            var tilemapRenderer = tilemapObject.AddComponent<TilemapRenderer>();
            tilemapRenderer.sortOrder = TilemapRenderer.SortOrder.TopLeft;
            tilemapRenderer.sortingOrder = sortOrder;

            return createdTilemap;
        }

        private void BuildTileDataCache()
        {
            _tileDataCache = new Dictionary<Vector2Int, TileData>();
            if (_generatedMaps != null)
            {
                BuildGeneratedTileDataCache();
                return;
            }

            var tiles = new Dictionary<Vector2Int, VulcanusTile>();
            var farmableCells = new HashSet<Vector2Int>();
            var freshwaterCells = new HashSet<Vector2Int>();

            // Cell properties combine across all authored layers, independent of
            // which layer supplies the terrain. Unmarked decoration cannot erase them.
            foreach (var layer in _terrainTilemap.layoutGrid.GetComponentsInChildren<Tilemap>(includeInactive: true))
                foreach (var cell in layer.cellBounds.allPositionsWithin)
                {
                    if (layer.GetTile(cell) is not VulcanusTile tile) continue;
                    var coords = new Vector2Int(cell.x, cell.y);
                    if (tile.IsFarmable) farmableCells.Add(coords);
                    if (tile.IsFreshwater) freshwaterCells.Add(coords);

                    // Prefer the terrain tile. Property-bearing tiles also define
                    // usable cells where no underlying terrain tile is painted.
                    if (layer == _terrainTilemap)
                        tiles[coords] = tile;
                    else if (tile.IsFarmable || tile.IsFreshwater)
                        tiles.TryAdd(coords, tile);
                }

            foreach (var (coords, tile) in tiles)
            {
                var isFarmable = farmableCells.Contains(coords);
                // Preserve the current rule that farmable cells use dirt terrain.
                var terrainType = isFarmable ? TerrainType.Dirt : ResolveTerrainType(coords, tile);
                if (terrainType == TerrainType.Invalid)
                    terrainType = TerrainType.Dirt;
                if (!_terrainDataByType.TryGetValue(terrainType, out var terrainData))
                    throw new InvalidOperationException($"Map cell {coords} requires configured terrain data for {terrainType}.");

                var tileData = new TileData(tile, coords.x, coords.y, terrainData,
                    GetWorldPositionFromTileCoordinates(coords), isFarmable, freshwaterCells.Contains(coords));
                if (isFarmable) tileData.TryEnableFarmland();
                _tileDataCache.Add(coords, tileData);
            }
        }

        /// <summary>One cell per map tile, farmable where the location's terrain palette says its main material is; no freshwater yet.</summary>
        private void BuildGeneratedTileDataCache()
        {
            for (var y = 0; y < _generatedMaps.Height; y++)
            for (var x = 0; x < _generatedMaps.Width; x++)
            {
                var material = _generated.TileMaterial(new Vector2Int(x, y));
                var terrainType = material switch
                {
                    GroundMaterial.Grass or GroundMaterial.ForestFloor => TerrainType.Grass,
                    GroundMaterial.Sand => TerrainType.Sand,
                    GroundMaterial.Dirt or GroundMaterial.Mud => TerrainType.Dirt,
                    GroundMaterial.Stone => TerrainType.Stone,
                    GroundMaterial.Gravel => TerrainType.Gravel,
                    GroundMaterial.Cobblestone => TerrainType.Cobblestone,
                    var ground => throw new InvalidOperationException($"Ground material {ground} has no terrain type."),
                };
                if (!_terrainDataByType.TryGetValue(terrainType, out var terrainData))
                    throw new InvalidOperationException($"Generated cell ({x}, {y}) requires configured terrain data for {terrainType}.");
                var coords = new Vector2Int(x, y);
                var tile = new TileData(null, x, y, terrainData, GetWorldPositionFromTileCoordinates(coords),
                    isFarmable: _generated.IsFarmable(material), isFreshwater: _generated.IsFreshwater(coords));
                if (tile.IsFarmable) tile.TryEnableFarmland();
                _tileDataCache.Add(coords, tile);
            }
        }

        private TerrainType ResolveTerrainType(Vector2Int coordinates, TileBase tileBase)
        {
            if (_currentMap != null && _currentMap.TryGetTerrainType(coordinates, out var terrainFromMap))
                return terrainFromMap;

            if (tileBase is VulcanusTile VulcanusTile)
                return VulcanusTile.TerrainType;

            return TerrainType.Invalid;
        }

        private void EnsureLocationMapInstance(LocationData location)
        {
            // Scene was generated with the map prefab already placed inside it — no need to spawn.
            if (FindFirstObjectByType<VulcanusImportedMap>() != null || FindFirstObjectByType<GeneratedLocation>() != null)
                return;

            Debug.LogWarning($"[MapManager] No VulcanusImportedMap found in scene for location '{location?.Id}'. Scene may be missing its map prefab.");
        }

        #endregion

        #region Plant Management

        private void ClearPlants()
        {
            for (int i = _plantParentGameObject.transform.childCount - 1; i >= 0; i--)
                Destroy(_plantParentGameObject.transform.GetChild(i).gameObject);
        }

        private void RestorePlants()
        {
            var locationId = _locationContext.Location?.Id;
            if (locationId == null) return;

            foreach (var (pos, state) in _plantManager.GetPlantStatesInLocation(locationId))
            {
                var tileData = GetTileDataAtCoordinates(pos);
                if (tileData == null) continue;
                SpawnPlantInstance(state.plantID, pos, tileData);
            }
        }

        private void SpawnPlantInstance(string plantId, Vector2Int pos, TileData tileData)
        {
            var manager = _plantManager;
            if (!manager.TryGetPlantData(plantId, out var plantData)) return;

            var go = new GameObject(plantData.label + "_" + plantId);
            go.SetActive(false);
            go.transform.SetParent(_plantParentGameObject.transform);
            go.transform.position = tileData.WorldPosition;

            var locationId = _locationContext.Location.Id;
            var crop = go.AddComponent<FarmablePlant>();
            _resolver.InjectGameObject(go);
            crop.Bind(locationId, pos, plantData, manager.GetPlantState(locationId, pos));
            go.SetActive(true);
        }

        #endregion

        #region Farmland Persistence

        private void RestoreFarmlandState()
        {
            var locationId = _locationContext.Location?.Id;
            if (locationId == null) return;

            foreach (var pair in _gameState.World.GetStates<FarmlandState>(locationId))
            {
                var coords = ParseFarmlandObjectId(pair.Key);
                var state = pair.Value;
                var tile = GetTileDataAtCoordinates(coords);
                if (tile == null || !tile.IsFarmable) continue;

                if (state.plowed) tile.TryPlow();
                if (state.irrigated && state.plowed) tile.TryWater();
                ShowFarmland(coords, state.plowed, state.irrigated && state.plowed);
            }
        }

        #endregion
    }
}
