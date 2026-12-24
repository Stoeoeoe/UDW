using System;
using UnityEngine;

namespace Core.World
{
    [Serializable]
    public struct BiomeSurfacePalette
    {
        public string sand;
        public string grass;
        public string dryGrass;
        public string rock;
        public string dirt;
    }

    /// <summary>
    /// Reusable visual and audio identity preset synced from Vulcanus <c>biomes/*.biome.json</c>.
    /// </summary>
    [CreateAssetMenu(menuName = "World/Biome Definition")]
    public sealed class BiomeDefinition : ScriptableObject
    {
        public string id;
        public string displayName;
        public string climate;
        public BiomeSurfacePalette surfacePalette;
        public string cliffRockType;
        public string[] atmosphereIds = Array.Empty<string>();
        public string oceanProfile;
        public string musicCue;
        public string musicPreset;
        public string sourcePath;
    }
}
