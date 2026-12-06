using System;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// Stands a 3D mesh on the terrain. The mesh is authored upright, as a model exported from Blender arrives: its up
    /// along Y. Here height runs along -Z, so this object turns to stand on its up axis and sits at the height of the
    /// ground under its parent's ground point. It belongs on a child of the object that holds the ground point, with the
    /// mesh beneath it, so the mesh can turn about its own up axis (<see cref="Spin"/>) and a lift to stand on its base
    /// stays a local offset. <see cref="GroundObject"/> binds it, as it binds a sprite's <see cref="UprightSprite"/>.
    /// </summary>
    public sealed class GroundMesh : MonoBehaviour
    {
        /// <param name="origin">World position of the maps' south-west corner.</param>
        public void Bind(IGroundHeight ground, Vector2 origin)
        {
            if (!transform.parent) throw new InvalidOperationException("A ground mesh needs a parent ground point.");
            var point = (Vector2)transform.parent.position;
            transform.rotation = Quaternion.Euler(-90, 0, 0);
            transform.position = new Vector3(point.x, point.y, -ground.GroundHeight(point - origin));
        }
    }
}
