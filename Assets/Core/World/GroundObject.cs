using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// Marks an object that stands on the ground, such as a spawned forage spot, a crop or a dropped item. While a location
    /// whose ground has height is loaded (<see cref="GroundSurface.Current"/>), every sprite below the object stands upright on
    /// the terrain on its bottom edge (<see cref="UprightSprite"/>), since its art is drawn for the top-down view; sprites
    /// it gets later, such as a crop's next growth stage, stand up as they arrive. Elsewhere it does nothing. Each sprite
    /// must sit on a child of the object, which keeps the ground point. A 3D mesh stands on the ground through a
    /// <see cref="GroundMesh"/> on a child.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class GroundObject : MonoBehaviour
    {
        private static readonly HashSet<GroundObject> Enabled = new();

        /// <summary>Stands up every enabled ground object, as a location's ground arrives (<see cref="GroundSurface.Current"/>).</summary>
        internal static void StandAll()
        {
            foreach (var groundObject in Enabled) groundObject.Stand();
        }

        private void OnEnable()
        {
            Enabled.Add(this);
            Stand();
        }

        private void OnDisable() => Enabled.Remove(this);

        // A new visual, such as a crop's next growth stage, arrives as a new child.
        private void OnTransformChildrenChanged() => Stand();

        private void Stand()
        {
            var ground = GroundSurface.Current;
            if (ground == null) return;
            foreach (var mesh in GetComponentsInChildren<GroundMesh>(true)) mesh.Bind(ground.Heights, ground.Origin);
            foreach (var sprite in GetComponentsInChildren<SpriteRenderer>(true))
            {
                if (sprite.transform == transform)
                    throw new InvalidOperationException($"Ground object '{name}' draws its sprite on its root; it must sit on a child.");
                if (sprite.TryGetComponent<UprightSprite>(out _)) continue;
                sprite.gameObject.AddComponent<UprightSprite>()
                    .Bind(ground.Heights, ground.SpriteMaterial, ground.Origin, onBottomEdge: true);
            }
        }
    }
}
