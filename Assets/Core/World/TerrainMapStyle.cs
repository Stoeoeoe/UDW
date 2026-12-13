using System;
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

        [Header("Light and sprites")]
        public Vector2 shadowPerLevel;
        public Color awayTint;
        public Color shadowTint;
        public Material spriteMaterial;
        public Sprite[] airShadows;
        public Material shadowMaterial;
        public MovementEffectSettings effects;

        [Header("Trees")]
        public Material hybridMaterial;
        public VulcanusObjectAsset tree;
        public Vector2Int treeGroundPixel;
        public TreeProxy treeProxy;

        [Header("Island")]
        public bool isIsland;
        public WaterProfile seaProfile;
        public Material oceanMaterial;
        public Material pondMaterial;

        [Header("Authored terrace")]
        public Texture2D houseKit;
        public Material houseMaterial;
        public HouseSpec house;

        internal void Validate(VulcanusImportedMap map)
        {
            if (!map.HasRelief || map.TileSize != LowResCamera.PixelsPerUnit)
                throw new InvalidOperationException($"Terrain map '{map.MapId}' needs relief and {LowResCamera.PixelsPerUnit}-pixel tiles.");
            if (!terrainPalette || !landMaterial || !cliff || !cliffMaterial || !cliffShadowMaterial || !ladderSprite
                || !spriteMaterial || airShadows == null || airShadows.Length == 0 || !shadowMaterial || !hybridMaterial || !tree)
                throw new InvalidOperationException($"Terrain style '{name}' needs its palette, materials, cliffs, ladder, tree and air shadows.");
            effects.Validate();
            if (isIsland)
            {
                if (!seaProfile || !oceanMaterial || (map.DrawnWater.Count > 0 && !pondMaterial))
                    throw new InvalidOperationException($"Island '{map.MapId}' needs its sea profile, ocean material and a pond material for drawn water.");
            }
            else if (!houseKit || !houseMaterial)
                throw new InvalidOperationException($"Authored terrace '{map.MapId}' needs a house kit and material.");
        }
    }
}
