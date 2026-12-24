using UnityEngine;

namespace Character
{
    /// <summary>The short, forward rectangle used by the starter sword and the enemy's slash.</summary>
    internal static class MeleeFootprint
    {
        private const float ForwardOffset = 0.62f;
        private const float HalfLength = 0.42f;
        private const float HalfWidth = 0.475f;

        public static Vector2 Cardinal(Vector2 facing) => Mathf.Abs(facing.x) >= Mathf.Abs(facing.y)
            ? new Vector2(Mathf.Sign(facing.x), 0f) : new Vector2(0f, Mathf.Sign(facing.y));

        public static Vector2 Center(Vector2 origin, Vector2 facing) => origin + facing * ForwardOffset;

        public static Vector2 Size(Vector2 facing) => (facing.x == 0f
            ? new Vector2(HalfWidth, HalfLength) : new Vector2(HalfLength, HalfWidth)) * 2f;

        public static bool Contains(Vector2 offset, Vector2 facing) =>
            Mathf.Abs(Vector2.Dot(offset, facing) - ForwardOffset) <= HalfLength &&
            Mathf.Abs(Vector2.Dot(offset, Vector2.Perpendicular(facing))) <= HalfWidth;
    }
}
