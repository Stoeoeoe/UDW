using UnityEngine;

namespace Core.TimeAndWeather
{
    /// <summary>Plays imported whole-pixel wind poses on the object's usual lit, depth-sorted sprite renderer.</summary>
    public sealed class CanopyWindSprite : MonoBehaviour
    {
        [SerializeField] private SpriteRenderer target;
        [SerializeField] private Sprite[] poses;

        public void Configure(SpriteRenderer renderer, Sprite[] bendPoses)
        {
            target = renderer;
            poses = bendPoses;
        }

        public void CopyTo(SpriteRenderer renderer) => renderer.gameObject.AddComponent<CanopyWindSprite>().Configure(renderer, poses);

        private void Update()
        {
            var bend = PixelWindDriver.CanopyBend(transform.position, Time.time, poses.Length - 1);
            var pose = poses[bend];
            if (target.sprite != pose) target.sprite = pose;
        }
    }
}
