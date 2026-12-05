using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>The terrain definitions a world's ground is painted with, one for each ground material.</summary>
    [CreateAssetMenu(menuName = "World/Terrain Palette")]
    public sealed class TerrainPalette : ScriptableObject
    {
        [Tooltip("One definition for each ground material.")]
        public TerrainDefinition[] definitions = Array.Empty<TerrainDefinition>();

        [Tooltip("Tint of a material's outermost texel where it lies over a material stacked lower.")]
        public Color rimTint = new(0.72f, 0.74f, 0.86f, 1);

        [Header("Farmland")]
        [Tooltip("Tilled soil, laid out like a definition's tiles: 16 px tall, 16 px wide variants. Import with Read/Write enabled.")]
        public Texture2D tilledTiles;

        [Tooltip("Watered soil, laid out like the tilled tiles.")]
        public Texture2D wateredTiles;

        [Tooltip("Tint of a tilled bed's outermost texel where it meets untilled ground.")]
        public Color farmlandEdgeTint = new(0.6f, 0.55f, 0.55f, 1);

        /// <summary>Whether a ground material can be tilled into farmland.</summary>
        public bool IsFarmable(GroundMaterial material)
        {
            foreach (var definition in definitions)
                if (definition && definition.material == material)
                    return definition.farmable;
            throw new InvalidOperationException($"Terrain palette '{name}' has no definition for {material}.");
        }

        /// <summary>The definitions by material, checked to cover every material once with readable art.</summary>
        public TerrainDefinition[] ByMaterial()
        {
            var byMaterial = new TerrainDefinition[GroundMaterialMap.MaterialCount];
            foreach (var definition in definitions)
            {
                if (!definition) throw new InvalidOperationException($"Terrain palette '{name}' has an empty definition slot.");
                if (byMaterial[(int)definition.material])
                    throw new InvalidOperationException($"Terrain palette '{name}' defines {definition.material} twice.");
                if (!definition.tiles || !definition.tiles.isReadable || definition.tiles.height != GroundPainter.TileSize
                    || definition.tiles.width % GroundPainter.TileSize != 0)
                    throw new InvalidOperationException($"Terrain definition '{definition.name}' needs readable tiles, 16 px tall and a multiple of 16 wide.");
                if (definition.patchTiles && (!definition.patchTiles.isReadable || definition.patchTiles.height != GroundPainter.TileSize
                    || definition.patchTiles.width % GroundPainter.TileSize != 0))
                    throw new InvalidOperationException($"Terrain definition '{definition.name}' needs readable patch tiles, 16 px tall and a multiple of 16 wide.");
                if (definition.farmable && (!tilledTiles || !wateredTiles))
                    throw new InvalidOperationException($"Terrain palette '{name}' needs tilled and watered tiles, as {definition.material} is farmable.");
                foreach (var scatter in definition.scatter)
                    if (!scatter.stamps || !scatter.stamps.isReadable || scatter.stamps.width % scatter.stamps.height != 0)
                        throw new InvalidOperationException($"Terrain definition '{definition.name}' needs readable stamps, square and side by side.");
                byMaterial[(int)definition.material] = definition;
            }

            for (var i = 0; i < byMaterial.Length; i++)
                if (!byMaterial[i])
                    throw new InvalidOperationException($"Terrain palette '{name}' has no definition for {(GroundMaterial)i}.");
            return byMaterial;
        }
    }
}
