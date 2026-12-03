using UnityEngine;

namespace Core.World
{
    public sealed class Footprint : MonoBehaviour
    {
        private const float Lifetime = 5;
        private SpriteRenderer _sole;
        private float _start;

        public void Show(Sprite sprite, Material material)
        {
            _sole = GetComponent<SpriteRenderer>();
            _sole.sprite = sprite;
            _sole.sharedMaterial = material;
            _sole.color = new Color(0, 0, 0, 0.42f);
            _start = Time.time;
        }

        private void Update()
        {
            float age = (Time.time - _start) / Lifetime;
            if (age >= 1) Destroy(gameObject);
            else _sole.color = new Color(0, 0, 0, 0.42f * (1 - Mathf.SmoothStep(0, 1, age)));
        }
    }
}
