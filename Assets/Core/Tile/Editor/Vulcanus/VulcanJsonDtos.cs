using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Core.Tile.Editor.Vulcanus
{
    // ── Project ───────────────────────────────────────────────────────────────

    internal class ProjectDto
    {
        [JsonProperty("version")] public string Version { get; set; } = "1.0";
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("tileSize")] public int TileSize { get; set; } = 16;
        [JsonProperty("defaultMapWidth")] public int DefaultMapWidth { get; set; } = 32;
        [JsonProperty("defaultMapHeight")] public int DefaultMapHeight { get; set; } = 32;

        [JsonProperty("terrainTypes")] public List<TerrainTypeDto> TerrainTypes { get; set; } = new();
        [JsonProperty("layerDefinitions")] public List<LayerDefinitionDto> LayerDefinitions { get; set; } = new();
        [JsonProperty("entityTypes")] public List<EntityTypeDto> EntityTypes { get; set; } = new();
        [JsonProperty("tileMetadataDefinitions")] public List<PropertyDefinitionDto> TileMetadataDefinitions { get; set; } = new();
    }

    internal class ItemDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("category")] public string Category { get; set; }
        [JsonProperty("icon")] public string Icon { get; set; }
        [JsonProperty("description")] public string Description { get; set; }
        [JsonProperty("maxStackSize")] public int MaxStackSize { get; set; } = 99;
        [JsonProperty("pickupSound")] public string PickupSound { get; set; }
        [JsonProperty("classId")] public string ClassId { get; set; }
        // Arbitrary typed properties for the class; persisted into the ItemDefinition instance when possible.
        [JsonProperty("classProperties")] public Dictionary<string, JToken> ClassProperties { get; set; } = new();
    }

    internal class TerrainTypeDto
    {
        [JsonProperty("id")] public string Id { get; set; } = "";
        [JsonProperty("displayName")] public string DisplayName { get; set; }
        [JsonProperty("color")] public string Color { get; set; }
    }

    internal class LayerDefinitionDto
    {
        [JsonProperty("id")] public string Id { get; set; } = "";
        [JsonProperty("name")] public string Name { get; set; } = "";
        [JsonProperty("type")] public string Type { get; set; } = "";
        [JsonProperty("color")] public string Color { get; set; }
        [JsonProperty("zIndex")] public int ZIndex { get; set; }
    }

    internal class EntityTypeDto
    {
        [JsonProperty("id")] public string Id { get; set; } = "";
        [JsonProperty("displayName")] public string DisplayName { get; set; } = "";
        [JsonProperty("category")] public string Category { get; set; } = "";
        [JsonProperty("group")] public string Group { get; set; } = "";
        [JsonProperty("description")] public string Description { get; set; } = "";
        [JsonProperty("icon")] public string Icon { get; set; } = "";
        [JsonProperty("placeholderColor")] public string PlaceholderColor { get; set; } = "";
        [JsonProperty("placeholderIcon")] public string PlaceholderIcon { get; set; } = "";
        [JsonProperty("properties")] public List<PropertyDefinitionDto> Properties { get; set; } = new();
        [JsonProperty("defaultSize")] public List<int> DefaultSize { get; set; } = new();
        [JsonProperty("sprite")] public EntitySpriteDto Sprite { get; set; }
        [JsonProperty("folderPath")] public string FolderPath { get; set; } = "";
    }

    internal class EntitySpriteDto
    {
        [JsonProperty("path")] public string Path { get; set; } = "";
    }

    // ── Tileset ───────────────────────────────────────────────────────────────

    internal class TilesetDto
    {
        [JsonProperty("version")] public int Version { get; set; } = 1;
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("spriteSheet")] public string SpriteSheet { get; set; }
        [JsonProperty("columns")] public int Columns { get; set; } = 1;
        [JsonProperty("tileCount")] public int TileCount { get; set; }

        // Keyed by tile-index string ("16", "17", …); sparse — missing entries are default tiles.
        [JsonProperty("tiles")] public Dictionary<string, TileMetaDto> Tiles { get; set; } = new();
        [JsonProperty("folderPath")] public string FolderPath { get; set; } = "";
        [JsonProperty("baseTilesetId")] public string BaseTilesetId { get; set; }
        [JsonProperty("season")] public string Season { get; set; }
    }

    internal class TileMetaDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("terrain")] public string Terrain { get; set; }
        [JsonProperty("terrainCorners")] public List<string> TerrainCorners { get; set; }
        [JsonProperty("tags")] public List<string> Tags { get; set; }
        [JsonProperty("collision")] public CollisionDto Collision { get; set; }
        [JsonProperty("properties")] public List<PropertyInstanceDto> Properties { get; set; } = new();
        [JsonProperty("pivotY")] public float? PivotY { get; set; }
        [JsonProperty("navigationCost")] public int? NavigationCost { get; set; }
    }

    internal class CollisionDto
    {
        [JsonProperty("type")] public string Type { get; set; } = "";
        [JsonProperty("shapes")] public List<CollisionShapeDto> Shapes { get; set; } = new();
    }

    internal class CollisionShapeDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("type")] public string Type { get; set; }
        [JsonProperty("points")] public List<List<float>> Points { get; set; } = new();
        [JsonProperty("x")] public float? X { get; set; }
        [JsonProperty("y")] public float? Y { get; set; }
        [JsonProperty("width")] public float? Width { get; set; }
        [JsonProperty("height")] public float? Height { get; set; }
    }

    internal class PropertyInstanceDto
    {
        [JsonProperty("key")] public string Key { get; set; }
        // Kept as raw token so importer can decide how to persist it.
        [JsonProperty("value")] public JToken Value { get; set; }
    }

    internal class PropertyDefinitionDto
    {
        [JsonProperty("key")] public string Key { get; set; }
        [JsonProperty("label")] public string Label { get; set; }
        [JsonProperty("type")] public string Type { get; set; }
        [JsonProperty("defaultValue")] public JToken DefaultValue { get; set; }
        [JsonProperty("required")] public bool Required { get; set; }
    }

    // ── Map ───────────────────────────────────────────────────────────────────

    /// <summary>Shared location envelope for both indoor and outdoor `.vmap` files.</summary>
    internal abstract class MapBaseDto
    {
        [JsonProperty("format")] public string Format { get; set; }
        [JsonProperty("version")] public int Version { get; set; } = 1;
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("width")] public int Width { get; set; } = 1;
        [JsonProperty("height")] public int Height { get; set; } = 1;
        [JsonProperty("folderPath")] public string FolderPath { get; set; } = "";
        [JsonProperty("metadata")] public MapMetadataDto Metadata { get; set; }
        [JsonProperty("anchors")] public List<AnchorDto> Anchors { get; set; } = new();
        [JsonProperty("triggers")] public List<MapTriggerDto> Triggers { get; set; } = new();
        [JsonProperty("locationLinks")] public List<LocationLinkDto> LocationLinks { get; set; } = new();
        [JsonProperty("entities")] public List<EntityInstanceDto> Entities { get; set; } = new();
    }

    /// <summary>2D tile-layer interior map (kept until interiors move to 3D).</summary>
    internal sealed class IndoorMapDto : MapBaseDto
    {
        [JsonProperty("baseTilesetId")] public string BaseTilesetId { get; set; }
        [JsonProperty("tilesetRefs")] public List<string> TilesetRefs { get; set; } = new();
        [JsonProperty("floors")] public List<MapFloorDto> Floors { get; set; } = new();
        [JsonProperty("layers")] public List<LayerDto> Layers { get; set; } = new();
        [JsonProperty("collisions")] public List<MapCollisionDto> Collisions { get; set; } = new();
    }

    /// <summary>Terrain-first outdoor map with no tile layers, z-orders, floors, or baked cliff boxes.</summary>
    internal sealed class OutdoorMapDto : MapBaseDto
    {
        [JsonProperty("relief")] public MapReliefDto Relief { get; set; }
        [JsonProperty("ground")] public GroundWeightsDto Ground { get; set; }
        [JsonProperty("water")] public WaterDataDto Water { get; set; }
        [JsonProperty("roads")] public List<RoadPathDto> Roads { get; set; } = new();
        [JsonProperty("stamps")] public List<StampInstanceDto> Stamps { get; set; } = new();
        [JsonProperty("buildings")] public List<BuildingInstanceDto> Buildings { get; set; } = new();
        [JsonProperty("objects")] public List<MapObjectInstanceDto> Objects { get; set; } = new();
        [JsonProperty("areas")] public List<AreaDto> Areas { get; set; } = new();
    }

    internal sealed class WaterDataDto
    {
        [JsonProperty("bodies")] public List<WaterBodyDto> Bodies { get; set; } = new();
        [JsonProperty("mask")] public WaterMaskDto Mask { get; set; }
    }

    internal sealed class RoadPathDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("points")] public List<List<float>> Points { get; set; } = new();
        [JsonProperty("width")] public float Width { get; set; }
        [JsonProperty("closed")] public bool Closed { get; set; }
        [JsonProperty("terrainId")] public string TerrainId { get; set; }
        [JsonProperty("fadesIn")] public bool FadesIn { get; set; }
        [JsonProperty("fadesOut")] public bool FadesOut { get; set; }
        [JsonProperty("patchy")] public bool Patchy { get; set; }
        [JsonProperty("tags")] public List<string> Tags { get; set; } = new();
    }

    internal static class MapDtoLoader
    {
        public static MapBaseDto Load(string assetPathOrAbsolute)
        {
            var raw = VulcanusImportHelpers.LoadDto<JObject>(assetPathOrAbsolute);
            var format = raw?["format"]?.Value<string>();
            return format switch
            {
                "indoor" => raw.ToObject<IndoorMapDto>(),
                "outdoor" => raw.ToObject<OutdoorMapDto>(),
                _ => throw new InvalidOperationException(
                    $"Map '{assetPathOrAbsolute}' must specify format 'indoor' or 'outdoor', got '{format ?? "(missing)"}'."),
            };
        }
    }

    /// <summary>A floor of an interior map; the map's floors show one at a time.</summary>
    internal class MapFloorDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
    }

    /// <summary>Ground shape of a baked island, one entry per tile at y * width + x with y = 0 the southern row.</summary>
    internal class MapReliefDto
    {
        [JsonProperty("moisture")] public List<float> Moisture { get; set; }
        [JsonProperty("levelCells")] public LevelCellsDto LevelCells { get; set; }
        [JsonProperty("slopes")] public List<int> Slopes { get; set; }
        [JsonProperty("ladders")] public List<ReliefTileDto> Ladders { get; set; }
        /// <summary>Optional per-map override for the rock type cliffs are drawn as.</summary>
        [JsonProperty("cliffRockType")] public string CliffRockType { get; set; }
        /// <summary>Optional ambient atmosphere preset IDs active on this map.</summary>
        [JsonProperty("atmosphereIds")] public List<string> AtmosphereIds { get; set; }
        /// <summary>Present when the map has rock, which comes to Unity as its bake (<c>baked/&lt;map&gt;/rock.vrock</c>).</summary>
        [JsonProperty("rockHeights")] public JToken RockHeights { get; set; }
        /// <summary>Present when the map has standalone rock pieces baked into <c>rock.vrock</c>.</summary>
        [JsonProperty("rockPieces")] public JToken RockPieces { get; set; }
    }

    /// <summary>Ground levels at 4x4 cells per tile, row-major from the north-west, as [level, run, ...] runs.</summary>
    internal class LevelCellsDto
    {
        [JsonProperty("cellsPerTile")] public int CellsPerTile { get; set; }
        [JsonProperty("rle")] public List<int> Rle { get; set; } = new();
    }

    internal class ReliefTileDto
    {
        [JsonProperty("x")] public int X { get; set; }
        [JsonProperty("y")] public int Y { get; set; }
    }

    internal class MapMetadataDto
    {
        // Known built-in fields
        [JsonProperty("description")] public string Description { get; set; }
        [JsonProperty("music")] public string Music { get; set; }
        [JsonProperty("musicCue")] public string MusicCue { get; set; }
        [JsonProperty("musicPreset")] public string MusicPreset { get; set; }
        [JsonProperty("ambience")] public string Ambience { get; set; }
        [JsonProperty("swellDirection")] public string SwellDirection { get; set; }
        [JsonProperty("oceanProfile")] public string OceanProfile { get; set; }

        // Catch-all for project-defined locationMetadataDefinitions keys
        [JsonExtensionData] public Dictionary<string, JToken> Extra { get; set; } = new();
    }

    internal class SpatialPrimitivesDto
    {
        [JsonProperty("triggers")] public List<MapTriggerDto> Triggers { get; set; } = new();
        [JsonProperty("anchors")] public List<AnchorDto> Anchors { get; set; } = new();
        [JsonProperty("collisions")] public List<MapCollisionDto> Collisions { get; set; } = new();
        [JsonProperty("paths")] public List<PathDto> Paths { get; set; } = new();
        [JsonProperty("areas")] public List<AreaDto> Areas { get; set; } = new();
    }

    internal class MapCollisionDto
    {
        /// <summary>The floor it belongs to on a map with floors; null for every floor.</summary>
        [JsonProperty("floor")] public string Floor { get; set; }
        [JsonProperty("group")] public string Group { get; set; }
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("label")] public string Label { get; set; }
        [JsonProperty("shape")] public string Shape { get; set; } = "rectangle";
        [JsonProperty("position")] public List<float> Position { get; set; }
        [JsonProperty("size")] public List<float> Size { get; set; }
        [JsonProperty("radius")] public float Radius { get; set; }
        [JsonProperty("points")] public List<List<float>> Points { get; set; } = new();
        [JsonProperty("tags")] public List<string> Tags { get; set; } = new();
    }

    internal class MapTriggerDto
    {
        /// <summary>The floor it belongs to on a map with floors; null for every floor.</summary>
        [JsonProperty("floor")] public string Floor { get; set; }
        [JsonProperty("cutsceneId")] public string CutsceneId { get; set; }
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("label")] public string Label { get; set; }
        [JsonProperty("type")] public string Type { get; set; } = "";
        [JsonProperty("shape")] public string Shape { get; set; } = "rectangle";
        [JsonProperty("position")] public List<float> Position { get; set; }
        [JsonProperty("size")] public List<float> Size { get; set; }
        [JsonProperty("points")] public List<List<float>> Points { get; set; } = new();
        [JsonProperty("tags")] public List<string> Tags { get; set; } = new();
    }

    internal class AnchorDto
    {
        /// <summary>The floor it belongs to on a map with floors; null for every floor.</summary>
        [JsonProperty("floor")] public string Floor { get; set; }
        [JsonProperty("group")] public string Group { get; set; }
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("position")] public List<float> Position { get; set; }
        [JsonProperty("facing")] public List<float> Facing { get; set; }
        [JsonProperty("rotation")] public float Rotation { get; set; }
        [JsonProperty("tags")] public List<string> Tags { get; set; } = new();
    }

    internal class LayerDto
    {
        /// <summary>The floor it belongs to on a map with floors; null for every floor.</summary>
        [JsonProperty("floor")] public string Floor { get; set; }
        [JsonProperty("floorSurface")] public bool FloorSurface { get; set; }
        [JsonProperty("id")] public string Id { get; set; } = "";
        [JsonProperty("name")] public string Name { get; set; } = "Layer";
        [JsonProperty("kind")] public string Kind { get; set; } = "visual";
        [JsonProperty("locked")] public bool Locked { get; set; }
        [JsonProperty("zOrder")] public int ZOrder { get; set; }
        [JsonProperty("sortingLayer")] public string SortingLayer { get; set; }
        [JsonProperty("opacity")] public float Opacity { get; set; } = 1f;
        [JsonProperty("visible")] public bool Visible { get; set; } = true;
        [JsonProperty("icon")] public string Icon { get; set; }
        [JsonProperty("definitionId")] public string DefinitionId { get; set; }

        // Tile layers: either a 2-D array (dense) or a sparse object.
        [JsonProperty("data")] public JToken Data { get; set; }

        // Water layers (kind == "water"): named bodies and a hand-drawn pixel mask instead of tiles.
        [JsonProperty("waterBodies")] public List<WaterBodyDto> WaterBodies { get; set; } = new();
        [JsonProperty("waterMask")] public WaterMaskDto WaterMask { get; set; }

        [JsonProperty("terrainData")] public JArray TerrainData { get; set; }
        [JsonProperty("terrainPalette")] public List<string> TerrainPalette { get; set; }

        // The main terrain layer of an outdoor map, in place of terrainData.
        [JsonProperty("groundWeights")] public GroundWeightsDto GroundWeights { get; set; }

        [JsonProperty("entities")] public List<EntityInstanceDto> Entities { get; set; } = new();

        // Object layers (kind == "object")
        [JsonProperty("objectInstances")] public List<MapObjectInstanceDto> ObjectInstances { get; set; } = new();

        // Building layers (kind == "building")
        [JsonProperty("buildings")] public List<BuildingInstanceDto> Buildings { get; set; } = new();

        // Stamp layers (kind == "stamp")
        [JsonProperty("stamps")] public List<StampInstanceDto> Stamps { get; set; } = new();
    }

    /// <summary>
    /// Each terrain's weight per cell, 0 to 255, at <see cref="CellsPerTile"/> cells along each side of a tile, as
    /// [weight, run, ...] runs row-major from the top-left. A cell's weights add up to 255, or to 0 where no terrain covers it.
    /// </summary>
    internal class GroundWeightsDto
    {
        [JsonProperty("width")] public int Width { get; set; }
        [JsonProperty("height")] public int Height { get; set; }
        [JsonProperty("cellsPerTile")] public int CellsPerTile { get; set; }
        [JsonProperty("materials")] public List<GroundWeightMaterialDto> Materials { get; set; } = new();
    }

    internal class GroundWeightMaterialDto
    {
        [JsonProperty("terrainId")] public string TerrainId { get; set; }
        [JsonProperty("rle")] public List<int> Rle { get; set; } = new();
    }

    /// <summary>
    /// Tile art on the ground: the tileset rectangle (tileX, tileY, width, height) in tiles, its north-west tile on the
    /// map tile (x, y), rows counted down.
    /// </summary>
    internal class StampInstanceDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("tilesetId")] public string TilesetId { get; set; }
        [JsonProperty("tileX")] public int TileX { get; set; }
        [JsonProperty("tileY")] public int TileY { get; set; }
        [JsonProperty("width")] public int Width { get; set; }
        [JsonProperty("height")] public int Height { get; set; }
        [JsonProperty("x")] public int X { get; set; }
        [JsonProperty("y")] public int Y { get; set; }
    }

    /// <summary>A building placed on the map, with its footprint's north-west tile at (x, y), y down.</summary>
    internal class BuildingInstanceDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("buildingId")] public string BuildingId { get; set; }
        [JsonProperty("x")] public int X { get; set; }
        [JsonProperty("y")] public int Y { get; set; }
    }

    /// <summary>
    /// Pixel mask at the project's logical resolution (tileSize pixels per tile), row-major from the top-left.
    /// `rle` is a flat list of [value, run, value, run, ...]: value 0 is empty, value n is `waterBodies[n - 1]`.
    /// </summary>
    internal class WaterMaskDto
    {
        [JsonProperty("width")] public int Width { get; set; }
        [JsonProperty("height")] public int Height { get; set; }
        [JsonProperty("rle")] public List<int> Rle { get; set; } = new();
    }

    internal class WaterBodyDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("waterType")] public string WaterType { get; set; }
        [JsonProperty("isFreshwater")] public bool IsFreshwater { get; set; }
        [JsonProperty("bankProfile")] public string BankProfile { get; set; }
        [JsonProperty("flow")] public List<FlowStrokeDto> Flow { get; set; } = new();
    }

    /// <summary>A freehand current in map pixels (top-left origin, y down): enters at the first point, leaves at the last.</summary>
    internal class FlowStrokeDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("points")] public List<List<float>> Points { get; set; } = new();
        [JsonProperty("width")] public float Width { get; set; }
        [JsonProperty("speed")] public float Speed { get; set; }
    }

    internal class MapObjectInstanceDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("objectId")] public string ObjectId { get; set; }
        [JsonProperty("x")] public int X { get; set; }
        [JsonProperty("y")] public int Y { get; set; }
        [JsonProperty("group")] public string Group { get; set; }
    }

    internal class ObjectDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("tilesetId")] public string TilesetId { get; set; }
        [JsonProperty("tiles")] public List<ObjectTileDto> Tiles { get; set; } = new();
        [JsonProperty("light")] public ObjectLightDto Light { get; set; }
        [JsonProperty("windPixels")] public int WindPixels { get; set; }
    }

    /// <summary>The object's light: the flame in pixels from its top-left, a #rrggbb colour and a radius in tiles.</summary>
    internal class ObjectLightDto
    {
        [JsonProperty("x")] public float X { get; set; }
        [JsonProperty("y")] public float Y { get; set; }
        [JsonProperty("color")] public string Color { get; set; }
        [JsonProperty("radius")] public float Radius { get; set; }
    }

    internal class ObjectTileDto
    {
        [JsonProperty("x")] public int X { get; set; }
        [JsonProperty("y")] public int Y { get; set; }
        [JsonProperty("tileIndex")] public int TileIndex { get; set; }
    }

    internal class EntityInstanceDto
    {
        /// <summary>The floor it belongs to on a map with floors; null for every floor.</summary>
        [JsonProperty("floor")] public string Floor { get; set; }
        [JsonProperty("group")] public string Group { get; set; }
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("typeId")] public string TypeId { get; set; } = "";
        [JsonProperty("layerId")] public string LayerId { get; set; } = "";
        [JsonProperty("label")] public string Label { get; set; } = "";
        [JsonProperty("position")] public List<float> Position { get; set; }
        [JsonProperty("rotation")] public float Rotation { get; set; }

        // Kept as raw token — reflected into MonoBehaviour fields by VulcanusEntityInitializer.
        [JsonProperty("properties")] public JToken Properties { get; set; }
        [JsonProperty("tags")] public List<string> Tags { get; set; } = new();
        [JsonProperty("timeScope")] public TimeScopeDto TimeScope { get; set; }
    }

    internal class TimeScopeDto
    {
        [JsonProperty("startTime")] public float StartTime { get; set; }
        [JsonProperty("endTime")] public float EndTime { get; set; }
        [JsonProperty("seasons")] public List<string> Seasons { get; set; } = new();
    }

    internal class PathDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("points")] public List<List<float>> Points { get; set; } = new();
        [JsonProperty("closed")] public bool Closed { get; set; }
        [JsonProperty("width")] public float Width { get; set; }
        [JsonProperty("tags")] public List<string> Tags { get; set; } = new();
    }

    internal class AreaDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("name")] public string Name { get; set; }
        [JsonProperty("shape")] public string Shape { get; set; }
        [JsonProperty("points")] public List<List<float>> Points { get; set; } = new();
        [JsonProperty("priority")] public int Priority { get; set; }
        [JsonProperty("tags")] public List<string> Tags { get; set; } = new();
    }

    internal class LocationLinkDto
    {
        [JsonProperty("id")] public string Id { get; set; }
        [JsonProperty("label")] public string Label { get; set; } = "";
        [JsonProperty("linkType")] public string LinkType { get; set; } = "door";
        [JsonProperty("triggerId")] public string TriggerId { get; set; }
        [JsonProperty("targetMapId")] public string TargetMapId { get; set; } = "";
        [JsonProperty("targetAnchorId")] public string TargetAnchorId { get; set; }
        [JsonProperty("tags")] public List<string> Tags { get; set; } = new();

        // Legacy placement fields kept for backward compatibility with older map files.
        [JsonProperty("sourcePosition")] public List<float> SourcePosition { get; set; }
        [JsonProperty("sourceAnchorId")] public string SourceAnchorId { get; set; }
        [JsonProperty("triggerSize")] public List<float> TriggerSize { get; set; }
        [JsonProperty("targetPosition")] public List<float> TargetPosition { get; set; }
        [JsonProperty("targetFacing")] public List<float> TargetFacing { get; set; }
        [JsonProperty("targetLinkId")] public string TargetLinkId { get; set; } = "";
        [JsonProperty("direction")] public string Direction { get; set; } = "";
    }
}
