using UnityEngine;

namespace Core.Tile.Vulcanus
{
    /// <summary>
    /// Shows a baked building's exterior in the <see cref="TileSeason"/>: each season with its own colour image has a
    /// material of its own; the others show the base material.
    /// </summary>
    [RequireComponent(typeof(MeshRenderer))]
    public sealed class SeasonalBuilding : MonoBehaviour
    {
        [SerializeField] private MeshRenderer target;
        [SerializeField] private Material baseMaterial;
        [SerializeField] private Material[] seasonMaterials; // by Season; null keeps the base material

        public void Configure(MeshRenderer renderer, Material[] materials)
        {
            target = renderer;
            baseMaterial = renderer.sharedMaterial;
            seasonMaterials = materials;
        }

        private void OnEnable()
        {
            TileSeason.Changed += Apply;
            Apply();
        }

        private void OnDisable() => TileSeason.Changed -= Apply;

        /// <summary>Shows the material for <see cref="TileSeason.Current"/>; the editor calls it where OnEnable does not run.</summary>
        public void Apply()
        {
            var season = TileSeason.Current;
            target.sharedMaterial = season is { } current && seasonMaterials[(int)current] ? seasonMaterials[(int)current] : baseMaterial;
        }
    }
}
