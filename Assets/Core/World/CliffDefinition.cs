using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// How a kind of cliff is drawn as meshes along the terrain's outlines (<see cref="CliffOutlines"/>): a wall textured
    /// with a strip, a lip and outline along its top edge, and a shadow at its foot. Proof of concept.
    /// </summary>
    [CreateAssetMenu(menuName = "World/Cliff Definition")]
    public sealed class CliffDefinition : ScriptableObject
    {
        [Tooltip("Wall strip for walls facing south, 16 px tall for one level, its top row along the cliff's top edge. It is " +
                 "made of 16 px wide blocks; along a wall each block is picked at random, so every block must join every other.")]
        public Texture2D face;

        [Tooltip("Growth hanging over the top edge of every wall, side walls included (not the lower walls of a tall " +
                 "cliff): a strip laid out like the face strip, transparent where the wall shows through.")]
        public Texture2D growth;

        [Tooltip("Strip for a wall with another wall above it, the lower levels of a tall cliff, laid out like the face " +
                 "strip. Empty uses the face strip.")]
        public Texture2D body;

        [Tooltip("Rock for walls facing east or west, which show as leaning bands, and for walls tapering beside ramps, laid " +
                 "out by screen texel. It is made of square blocks as tall as the texture (a power of two), side by side; " +
                 "each block is picked at random per square, so every block must join every other on all sides.")]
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
