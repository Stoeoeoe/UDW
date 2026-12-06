using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// Turns its object about its own up axis (Y) at a steady speed: a real 3D rotation of a mesh, not a flipbook. The
    /// turn moves in whole steps, because a smooth turn makes the texture and edges of a low-res render shimmer from
    /// frame to frame; in steps, each pose is steady, as the frames of pixel art are.
    /// </summary>
    public sealed class Spin : MonoBehaviour
    {
        [Tooltip("Degrees per second about the local up axis.")]
        [SerializeField] private float degreesPerSecond = 45;

        [Tooltip("Degrees per step. Zero turns smoothly.")]
        [SerializeField, Min(0)] private float stepDegrees;

        private void Update()
        {
            var angle = Time.time * degreesPerSecond;
            if (stepDegrees > 0) angle = Mathf.Floor(angle / stepDegrees) * stepDegrees;
            transform.localRotation = Quaternion.Euler(0, angle, 0);
        }
    }
}
