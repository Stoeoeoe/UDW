using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// How one ground material looks when the ground is painted (<see cref="GroundPainter"/>): its tiles, and detail
    /// scattered over it.
    /// </summary>
    [CreateAssetMenu(menuName = "World/Terrain Definition")]
    public sealed class TerrainDefinition : ScriptableObject
    {
        public GroundMaterial material;

        [Tooltip("The material's tiles: 16 px tall, made of 16 px wide variants; every tile of ground takes one at random. " +
                 "Import with Read/Write enabled.")]
        public Texture2D tiles;
        public int[] tileWeights;

        [Header("Patches")]
        [Tooltip("Alternate tiles shown in patches of the material, such as dry grass in lush grass, laid out like the " +
                 "tiles. Gameplay still sees the material. Empty: no patches. Import with Read/Write enabled.")]
        public Texture2D patchTiles;

        [Tooltip("Typical size of a patch, in tiles.")]
        [Min(0.5f)] public float patchSize = 5;

        [Tooltip("Roughly how much of the material the patches cover, from none to all.")]
        [Range(0, 1)] public float patchAmount = 0.3f;

        [Tooltip("Detail stamped over the material, such as tufts or pebbles.")]
        public TerrainScatter[] scatter = Array.Empty<TerrainScatter>();

        public TerrainVariation[] variations = Array.Empty<TerrainVariation>();
        public Core.Tile.SurfaceSound footsteps;
        public int edgePriority = -1;

        [Header("Emission")]
        [Range(0, 1), Tooltip("Self-emission strength (0 = fully daylit, 1 = glows in shadows and night).")]
        public float emission;
        [Tooltip("Optional grayscale mask strip laid out like Tiles (same width and 16 px height); multiplies Emission (or uses mask directly if Emission is 0).")]
        public Texture2D emissionMask;
    }

    [Serializable]
    public struct TerrainVariation
    {
        public string id;
        public Texture2D tiles;
        public int[] tileWeights;
        public float patchSize;
        public float coverage;
        public TerrainVariationInput input;
        public bool lessThan;
        public float threshold;

        public bool Applies(float height, float shoreDistance, float moisture)
        {
            if (input == TerrainVariationInput.Random) return true;
            var value = input switch
            {
                TerrainVariationInput.Height => height,
                TerrainVariationInput.Shore => shoreDistance,
                _ => moisture,
            };
            return lessThan ? value < threshold : value > threshold;
        }
    }

    public enum TerrainVariationInput { Random, Height, Shore, Moisture }

    /// <summary>Detail a terrain definition scatters over its material.</summary>
    [Serializable]
    public struct TerrainScatter
    {
        [Tooltip("Stamps side by side, each a square as tall as the texture, transparent around the detail. Import with " +
                 "Read/Write enabled.")]
        public Texture2D stamps;

        [Tooltip("Optional named weights for the stamps from left to right. Empty gives every stamp the same chance. Zero disables a stamp.")]
        public TerrainStampRarity[] rarity;

        [Tooltip("Only on the island's beach and shallow sand shelf, within two tiles of the waterline.")]
        public bool beachOnly;

        [Tooltip("Stamps per tile of the material, on average.")]
        [Min(0)] public float perTile;

        [Tooltip("Texels a stamp keeps from any other material.")]
        [Min(0)] public int edgeClearance;

        [Tooltip("Typical size of a clump of detail, in tiles; 0 spreads it evenly.")]
        [Min(0)] public float clumpSize;

        [Tooltip("Roughly how much of the material the clumps cover; the detail grows only there, as densely as Per Tile.")]
        [Range(0, 1)] public float clumpAmount;
    }

    [Serializable]
    public struct TerrainStampRarity
    {
        public string decoration;
        [Range(0, 100)] public int weight;
    }
}
