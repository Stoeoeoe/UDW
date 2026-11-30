using System;
using UnityEngine;

namespace Core.PixelWorld
{
    /// <summary>Plays a short sprite animation once on its renderer, then removes the given root object.</summary>
    [RequireComponent(typeof(SpriteRenderer))]
    public sealed class DustPuff : MonoBehaviour
    {
        private Sprite[] _frames;
        private float _frameTime;
        private float _start;
        private GameObject _root;

        public void Play(Sprite[] frames, float frameTime, GameObject root)
        {
            if (frames == null || frames.Length == 0 || frameTime <= 0 || !root)
                throw new ArgumentException("A dust puff needs frames, a frame time and the object to remove when done.");
            _frames = frames;
            _frameTime = frameTime;
            _root = root;
            _start = Time.time;
            GetComponent<SpriteRenderer>().sprite = frames[0];
        }

        private void Update()
        {
            if (_frames == null) return;
            var frame = (int)((Time.time - _start) / _frameTime);
            if (frame >= _frames.Length)
            {
                Destroy(_root);
                return;
            }

            GetComponent<SpriteRenderer>().sprite = _frames[frame];
        }
    }
}
