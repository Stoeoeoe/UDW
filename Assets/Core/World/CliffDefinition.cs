using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// How a kind of cliff is drawn as meshes along the terrain's outlines (<see cref="CliffOutlines"/>): a wall textured
    /// with a strip, a lip and outline along its top edge, and a shadow at its foot.
    /// </summary>
    [CreateAssetMenu(menuName = "World/Cliff Definition")]
    public sealed class CliffDefinition : ScriptableObject
    {
        [Tooltip("Optional growth hanging over exposed south-facing walls. A 16 px tall strip of 16 px wide blocks " +
                 "with matching side borders, transparent where the rock shows through.")]
        public Texture2D growth;

        [InspectorName("Wall Rock")]
        [Tooltip("Rock shared by every wall. Lay out 16 equal groups of power-of-two square blocks side by side. " +
                 "The group index encodes the two edge profiles as bits, low to high: west, east, south, north.")]
        public Texture2D side;

        [Tooltip("Texels a wall facing east or west leans out at its foot, so it shows on screen.")]
        [Min(0)] public float leanTexels = 6;

        [Tooltip("Width in texels of the lip along the top of a drop to the north, east or west, outline included.")]
        [Min(1)] public float capTexels = 3;

        [Tooltip("Width in texels of the lip above a wall facing south.")]
        [Min(0)] public float southCapTexels = 1;

        [Tooltip("Width in texels of the shadow at the foot of a wall facing south.")]
        [Min(0)] public float footShadowTexels = 3;

        public Color lipTint = new(1.35f, 1.35f, 1.2f, 1);
        [Tooltip("Tint of the one-pixel outlines along the top of every drop and the foot of every wall.")]
        public Color outlineTint = new(0.6f, 0.62f, 0.76f, 1);
    }
}
