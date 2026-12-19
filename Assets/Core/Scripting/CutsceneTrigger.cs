using System;
using Character;
using Core.Location;
using UnityEngine;
using VContainer;

namespace Core.Scripting
{
    /// <summary>One start attempt per player visit, including a player already inside when the map becomes ready.</summary>
    [DefaultExecutionOrder(400)]
    [RequireComponent(typeof(Collider2D))]
    public sealed class CutsceneTrigger : MonoBehaviour
    {
        [SerializeField] private string cutsceneId;
        private Collider2D _area;
        [Inject] private LevelManager _level;
        [Inject] private CutsceneRunner _runner;
        [Inject] private CharacterManager _characters;
        private bool _playerInside;
        private bool _attempted;
        private bool _leftDuringCutscene;
        public string CutsceneId => cutsceneId;

#if UNITY_EDITOR
        public void Configure(string id) => cutsceneId = id;
#endif

        private void Awake()
        {
            if (string.IsNullOrWhiteSpace(cutsceneId)) throw new InvalidOperationException("A cutscene trigger requires its permanent cutscene ID.");
            _area = GetComponent<Collider2D>();
            if (!_area.isTrigger) throw new InvalidOperationException("A cutscene trigger requires a trigger collider.");
            _runner.Resolve(cutsceneId); // Broken bindings fail before a player enters the area.
        }

        private void OnEnable()
        {


            _level.LocationReady += OnReady;
            _runner.Finished += OnCutsceneFinished;
            if (_level.SceneReady) CheckInitialOverlap();
        }

        private void OnDisable()
        {
            _level.LocationReady -= OnReady;
            _runner.Finished -= OnCutsceneFinished;
            _playerInside = false;
            _attempted = false;
            _leftDuringCutscene = false;
        }

        private void OnReady(LocationData location) => CheckInitialOverlap();

        private void CheckInitialOverlap()
        {
            RefreshPlayerOverlap();
            TryActivate();
        }

        private void FixedUpdate()
        {
            if (!_level.SceneReady) return;
            bool wasInside = _playerInside;
            RefreshPlayerOverlap();
            if (_playerInside)
            {
                TryActivate();
                return;
            }
            if (!wasInside) return;
            if (_attempted && _runner.IsRunning) _leftDuringCutscene = true;
            else
            {
                _attempted = false;
                _leftDuringCutscene = false;
            }
        }

        private void RefreshPlayerOverlap() =>
            _playerInside = _characters.MainCharacter.PhysicalTerrain.OverlapsFootprint(_area);

        private void OnCutsceneFinished(CutsceneRun run)
        {
            if (!_leftDuringCutscene) return;
            _leftDuringCutscene = false;
            // Staging and restoration belong to the same player visit.
            RefreshPlayerOverlap();
            _attempted = _playerInside;
        }

        private void TryActivate()
        {
            if (_attempted || !_level.SceneReady || !_playerInside) return;
            _attempted = true; // Busy requests are rejected once, never queued until the other scene finishes.
            _runner.TryStart(cutsceneId, out _);
        }
    }
}
