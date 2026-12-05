using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// A road painted over the ground as a curve (<see cref="GroundPainter"/>): its points in tile units from the world's
    /// south-west corner, its width in tiles, its material, and whether its start or end fades into the ground, where
    /// it meets a gap.
    /// </summary>
    public sealed class GroundRoad
    {
        public Vector2[] Points { get; }
        public float Width { get; }
        public GroundMaterial Material { get; }
        public bool FadesIn { get; }
        public bool FadesOut { get; }

        public GroundRoad(Vector2[] points, float width, GroundMaterial material, bool fadesIn = false, bool fadesOut = false)
        {
            if (points == null || points.Length < 2) throw new ArgumentException("A road needs two or more points.", nameof(points));
            if (!(width > 0)) throw new ArgumentOutOfRangeException(nameof(width), "A road needs a positive width.");
            Points = points;
            Width = width;
            Material = material;
            FadesIn = fadesIn;
            FadesOut = fadesOut;
        }
    }
}
