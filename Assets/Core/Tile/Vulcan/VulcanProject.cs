using System;
using Core.Common;
using Newtonsoft.Json;
using UnityEngine;

namespace Core.Tile.Vulcanus
{
    /// <summary>A Vulcanus project's settings, read straight from its .vproj file.</summary>
    [CreateAssetMenu(fileName = "VulcanusProject", menuName = "Game/Vulcanus/Project")]
    public class VulcanusProject : ScriptableObject
    {
        [Serializable]
        public struct TerrainDefinition
        {
            public string id;
            public string displayName;
            [JsonConverter(typeof(HexColorJsonConverter))] public Color color;
        }

        [Serializable]
        public struct LayerDefinition
        {
            public string id;
            public string name;
            public string type;
            [JsonConverter(typeof(HexColorJsonConverter))] public Color color;
            public int zIndex;
        }

        [Serializable]
        public struct PropertyDefinition
        {
            public string key;
            public string label;
            public string type;
            [JsonConverter(typeof(RawJsonJsonConverter))] public string defaultValue;
            public bool required;
        }

        [Serializable]
        public class EntityPrefabMapping
        {
            [HideInInspector] public string entityTypeId;
            [HideInInspector] public string entityDisplayName;
            public VulcanEntityDefinition entityDefinition;
            public GameObject prefab;
            public string[] candidatePrefabPaths = Array.Empty<string>();

            public string GetEntityTypeId() => entityDefinition != null ? entityDefinition.Id : entityTypeId;

            public string GetEntityDisplayName() => entityDefinition != null ? entityDefinition.DisplayName : entityDisplayName;

            public void BindDefinition(VulcanEntityDefinition definition)
            {
                entityDefinition = definition;
                entityTypeId = definition != null ? definition.Id : entityTypeId;
                entityDisplayName = definition != null ? definition.DisplayName : entityDisplayName;
            }
        }

        /// <summary>
        /// The game's light, shared by every map: shadows reach <c>shadowEast</c> and <c>shadowNorth</c> tiles per level
        /// of height, and the sun stands opposite them. Faces are shaded by a light of their own, which stands as the sun
        /// would to cast shadows <c>shadeEast</c> and <c>shadeNorth</c>: so faces can be lit from the front while shadows
        /// drop away from the camera's side. The tints multiply faces turned from the shading light and places in shadow.
        /// </summary>
        [Serializable]
        public struct GameLightDefinition
        {
            public float shadowEast;
            public float shadowNorth;
            public float shadeEast;
            public float shadeNorth;
            [JsonConverter(typeof(HexColorJsonConverter))] public Color awayTint;
            [JsonConverter(typeof(HexColorJsonConverter))] public Color shadowTint;

            public Vector2 ShadowPerLevel => new(shadowEast, shadowNorth);
            public Vector2 ShadePerLevel => new(shadeEast, shadeNorth);

            /// <summary>Whether the project sets it: authored tints are opaque, and a project without one leaves them clear.</summary>
            public bool Authored => awayTint.a > 0 && shadowTint.a > 0;
        }

        [field: SerializeField] public string Version { get; private set; }
        [field: SerializeField] public string Name { get; private set; }
        [field: SerializeField] public int TileSize { get; private set; }
        [field: SerializeField] public int DefaultMapWidth { get; private set; }
        [field: SerializeField] public int DefaultMapHeight { get; private set; }
        [field: SerializeField] public TerrainDefinition[] TerrainTypes { get; private set; } = Array.Empty<TerrainDefinition>();
        [field: SerializeField] public LayerDefinition[] LayerDefinitions { get; private set; } = Array.Empty<LayerDefinition>();
        [field: SerializeField] public PropertyDefinition[] TileMetadataDefinitions { get; private set; } = Array.Empty<PropertyDefinition>();
        [field: SerializeField] public GameLightDefinition GameLight { get; private set; }

        [field: Header("Mappings")]
        [field: SerializeField] public ItemClassMapping[] ItemClasses { get; private set; } = Array.Empty<ItemClassMapping>();

        [field: Header("Importer Diagnostics")]
        [field: SerializeField] public string[] MappingWarnings { get; private set; } = Array.Empty<string>();

        [Serializable]
        public class ItemClassMapping
        {
            public string id;
            public string className;
        }
    }
}
