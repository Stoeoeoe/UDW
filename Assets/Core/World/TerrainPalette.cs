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
        public IslandGround[] mapTerrain = Array.Empty<IslandGround>();

        [Tooltip("Tint of a material's outermost texel where it lies over a material stacked lower.")]
        public Color rimTint = new(0.72f, 0.74f, 0.86f, 1);

        [Min(0), Tooltip("Texels from the coast over which the seabed rises to the beach and the sea fades in over it.")]
        public float beachSlope;

        [Range(0, 4)] public float edgeWidth = 2.5f;
        [Range(0, 1)] public float edgeRoughness = 1;
        public TerrainTransition[] transitions = Array.Empty<TerrainTransition>();
        [Tooltip("A loop for the coast. Empty uses the island's synthesized surf.")]
        public AudioClip surfLoop;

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
                ValidateWeights(definition.tileWeights, definition.tiles.width / GroundPainter.TileSize, definition.name);
                if (definition.patchTiles && (!definition.patchTiles.isReadable || definition.patchTiles.height != GroundPainter.TileSize
                    || definition.patchTiles.width % GroundPainter.TileSize != 0))
                    throw new InvalidOperationException($"Terrain definition '{definition.name}' needs readable patch tiles, 16 px tall and a multiple of 16 wide.");
                if (definition.farmable && (!tilledTiles || !wateredTiles))
                    throw new InvalidOperationException($"Terrain palette '{name}' needs tilled and watered tiles, as {definition.material} is farmable.");
                var variationIds = new System.Collections.Generic.HashSet<string>();
                foreach (var variation in definition.variations)
                {
                    if (!variationIds.Add(variation.id) || !variation.tiles || !variation.tiles.isReadable
                        || variation.tiles.height != GroundPainter.TileSize || variation.tiles.width % GroundPainter.TileSize != 0
                        || !float.IsFinite(variation.patchSize) || variation.patchSize < 0.5f
                        || !(variation.coverage >= 0 && variation.coverage <= 1))
                        throw new InvalidOperationException($"Invalid or duplicate terrain variation '{variation.id}' on '{definition.name}'.");
                    ValidateWeights(variation.tileWeights, variation.tiles.width / GroundPainter.TileSize, variation.id);
                }
                foreach (var scatter in definition.scatter)
                {
                    if (!scatter.stamps || !scatter.stamps.isReadable || scatter.stamps.width % scatter.stamps.height != 0)
                        throw new InvalidOperationException($"Terrain definition '{definition.name}' needs readable stamps, square and side by side.");
                    if (!float.IsFinite(scatter.perTile) || scatter.perTile < 0 || scatter.edgeClearance < 0
                        || !float.IsFinite(scatter.clumpSize) || scatter.clumpSize < 0
                        || !(scatter.clumpAmount >= 0 && scatter.clumpAmount <= 1))
                        throw new InvalidOperationException($"Terrain definition '{definition.name}' has invalid scatter settings for '{scatter.stamps.name}'.");
                    if (scatter.rarity == null || scatter.rarity.Length == 0) continue;
                    if (scatter.rarity.Length != scatter.stamps.width / scatter.stamps.height)
                        throw new InvalidOperationException($"Terrain definition '{definition.name}' needs one rarity entry per stamp in '{scatter.stamps.name}'.");
                    var totalWeight = 0;
                    foreach (var entry in scatter.rarity)
                    {
                        if (string.IsNullOrWhiteSpace(entry.decoration) || entry.weight < 0 || entry.weight > 100)
                            throw new InvalidOperationException($"Terrain definition '{definition.name}' needs named decorations and rarity weights from 0 to 100 in '{scatter.stamps.name}'.");
                        totalWeight += entry.weight;
                    }
                    if (totalWeight == 0)
                        throw new InvalidOperationException($"Terrain definition '{definition.name}' needs at least one positive rarity weight in '{scatter.stamps.name}'.");
                }
                byMaterial[(int)definition.material] = definition;
            }

            for (var i = 0; i < byMaterial.Length; i++)
                if (!byMaterial[i])
                    throw new InvalidOperationException($"Terrain palette '{name}' has no definition for {(GroundMaterial)i}.");
            return byMaterial;
        }

        private static void ValidateWeights(int[] weights, int count, string name)
        {
            if (weights == null || weights.Length == 0) return;
            if (weights.Length != count || Array.Exists(weights, weight => weight < 0 || weight > 100)
                || !Array.Exists(weights, weight => weight > 0))
                throw new InvalidOperationException($"Terrain '{name}' needs one tile weight from 0 to 100 per tile, with at least one positive weight.");
        }
    }

    [Serializable]
    public struct TerrainTransition
    {
        public GroundMaterial from, into;
        public float width, roughness;
    }
}
