using System;
using Character;
using Core.Events;
using Core.Location;
using UnityEngine;
using VContainer;

namespace Core.Tile.Vulcanus
{
    public class VulcanusMapTrigger : MonoBehaviour
    {
        [SerializeField] private string triggerId;
        [SerializeField] private string label;
        [SerializeField] private string triggerType;
        [SerializeField] private string shape;
        [SerializeField] private string[] tags = Array.Empty<string>();
        [Inject] private CharacterManager _characters;
        private Collider2D _footprint;
        private ILocationLink _link;
        private bool _physicalOverlap;

        public string TriggerId => triggerId;

        private void Awake()
        {
            _footprint = GetComponent<Collider2D>();
            _link = GetComponent<ILocationLink>();
        }

        private void OnDisable() => _physicalOverlap = false;

        private void FixedUpdate()
        {
            var player = _characters.MainCharacter;
            var terrain = player ? player.PhysicalTerrain : null;
            if (!terrain || !terrain.IsIndoor) return;
            // An indoor trigger belongs to the active floor. The 3D body uses the authored
            // trigger footprint and its capsule's XY circle, including partial tile contact.
            var capsule = terrain.PhysicalCapsule;
            var point = (Vector2)capsule.transform.position;
            bool overlaps = (_footprint.ClosestPoint(point) - point).sqrMagnitude <= capsule.radius * capsule.radius;
            if (overlaps == _physicalOverlap) return;
            _physicalOverlap = overlaps;
            if (overlaps)
            {
                RaiseEntered();
                if (_link) _link.EnterFootprint(player);
            }
            else if (_link) _link.ExitPhysicalFootprint(player);
        }

        private void OnTriggerEnter2D(Collider2D other)
        {
            if (!other.isTrigger && other.GetComponentInParent<MainCharacter>() is { PhysicalTerrain: null }) RaiseEntered();
        }

        private void RaiseEntered() => EventBus<MapTriggerEnteredEvent>.Raise(new MapTriggerEnteredEvent { TriggerId = triggerId });
        public string Label => label;
        public string TriggerType => triggerType;
        public string Shape => shape;
        public string[] Tags => tags;

        public void Configure(string id, string displayName, string type, string triggerShape, string[] triggerTags)
        {
            triggerId = id ?? string.Empty;
            label = string.IsNullOrWhiteSpace(displayName) ? triggerId : displayName;
            triggerType = type ?? string.Empty;
            shape = string.IsNullOrWhiteSpace(triggerShape) ? "rectangle" : triggerShape;
            tags = triggerTags ?? Array.Empty<string>();
        }
    }
}
