using System;
using System.Linq;
using Core.Tile.Vulcanus;
using Core.Tile.Water;
using UnityEngine;

namespace Core.World
{
    /// <summary>The Unity assets a Vulcanus map uses when it imports as 3D terrain.</summary>
    public sealed class TerrainMapStyle : ScriptableObject
    {
        public const int Seed = 1;

        [Header("Ground and cliffs")]
        public TerrainPalette terrainPalette;
        public Material landMaterial;
        public CliffDefinition cliff;
        public Material cliffMaterial;
        public Material cliffShadowMaterial;
        public Sprite ladderSprite;

        [Header("Sprites")]
        public Material spriteMaterial;
        public Sprite[] airShadows;
        public Material shadowMaterial;
        public MovementEffectSettings effects;

        [Header("Trees")]
        public Material hybridMaterial;
        public VulcanusObjectAsset tree;
        public Vector2Int treeGroundPixel;
        public TreeProxy treeProxy;

        [Header("Water")]
        public WaterProfile seaProfile;
        public Material oceanMaterial;
        public Material pondMaterial;

        internal void Validate(VulcanusImportedMap map)
        {
            if (!map.HasRelief || map.TileSize != LowResCamera.PixelsPerUnit)
                throw new InvalidOperationException($"Terrain map '{map.MapId}' needs relief and {LowResCamera.PixelsPerUnit}-pixel tiles.");
            if (!terrainPalette || !landMaterial || !cliff || !cliffMaterial || !cliffShadowMaterial || !ladderSprite
                || !spriteMaterial || airShadows == null || airShadows.Length == 0 || !shadowMaterial || !hybridMaterial || !tree)
                throw new InvalidOperationException($"Terrain style '{name}' needs its palette, materials, cliffs, ladder, tree and air shadows.");
            effects.Validate();
            var oceanProfile = map.OceanProfile ? map.OceanProfile : seaProfile;
            var effectiveOceanMaterial = oceanProfile && oceanProfile.oceanMaterial ? oceanProfile.oceanMaterial : oceanMaterial;
            if (map.ReliefLevels.Any(level => level < 0) && (!oceanProfile || !effectiveOceanMaterial))
                throw new InvalidOperationException($"Terrain style '{name}' needs a sea profile (or map oceanProfile) and ocean material for the sea of map '{map.MapId}'.");
            if (map.DrawnWater.Count > 0 && (!seaProfile || !pondMaterial))
                throw new InvalidOperationException($"Terrain style '{name}' needs a sea profile and pond material for the ponds of map '{map.MapId}'.");
        }
    }
}
