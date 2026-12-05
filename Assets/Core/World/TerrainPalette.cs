using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>The terrain definitions a world's ground is painted with, one for each ground material. Proof of concept.</summary>
    [CreateAssetMenu(menuName = "World/Terrain Palette")]
    public sealed class TerrainPalette : ScriptableObject
    {
        [Tooltip("One definition for each ground material.")]
        public TerrainDefinition[] definitions = Array.Empty<TerrainDefinition>();

        [Tooltip("Tint of a material's outermost texel where it lies over a material stacked lower.")]
        public Color rimTint = new(0.72f, 0.74f, 0.86f, 1);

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
