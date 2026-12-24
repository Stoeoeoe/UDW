using UnityEngine;

namespace Character
{
    /// <summary>A reusable practice target for comparing a clean hit with a whiff.</summary>
    [DisallowMultipleComponent, RequireComponent(typeof(BoxCollider2D))]
    public sealed class SwordPracticeTarget : MonoBehaviour
    {
        [SerializeField] private SpriteRenderer visual;
        private Vector3 _restPosition;
        private Color _restColor;
        private Vector3 _recoil;
        private float _remaining;

        private const float RecoilDuration = 0.14f;
        private const float FlashDuration = 0.065f;

        internal bool IsReacting => _remaining > 0f;

        private void Awake()
        {
            if (!visual || !visual.sprite || visual.transform.parent != transform || !GetComponent<BoxCollider2D>().isTrigger)
                throw new System.InvalidOperationException($"Practice target '{name}' requires a child sprite and a trigger collider.");
            _restPosition = visual.transform.localPosition;
            _restColor = visual.color;
        }

        internal void Strike(Vector2 direction)
        {
            _recoil = transform.InverseTransformVector((Vector3)direction * 0.16f);
            _remaining = RecoilDuration;
            ApplyReaction();
        }

        private void Update()
        {
            if (_remaining <= 0f) return;
            _remaining = Mathf.Max(0f, _remaining - Time.deltaTime);
            ApplyReaction();
        }

        private void ApplyReaction()
        {
            visual.transform.localPosition = _restPosition + _recoil * (_remaining / RecoilDuration);
            visual.color = _remaining > RecoilDuration - FlashDuration ? new Color(2f, 1.65f, 1.15f) : _restColor;
        }
    }
}
