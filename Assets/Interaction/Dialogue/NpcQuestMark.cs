using System;
using Character;
using Core.Quests;
using UnityEngine;

namespace Interaction.Dialogue
{
    /// <summary>Shows a quest mark above a character while an active quest has a talk or deliver objective for them.</summary>
    internal sealed class NpcQuestMark : IDisposable
    {
        private readonly GameCharacter _character;
        private readonly QuestService _quests;
        private readonly QuestSettings _settings;
        private SpriteRenderer _renderer;

        public NpcQuestMark(GameCharacter character, QuestService quests, QuestSettings settings)
        {
            _character = character;
            _quests = quests;
            _settings = settings;
            _quests.StateChanged += Refresh;
            Refresh();
        }

        public void Refresh()
        {
            if (!_character || !_character.Definition) return;
            var marked = _quests.HasObjectiveFor(_character.CharacterId);
            if (marked && !_renderer) _renderer = CreateMark();
            if (_renderer) _renderer.enabled = marked;
        }

        public void Dispose()
        {
            _quests.StateChanged -= Refresh;
            if (_renderer) UnityEngine.Object.Destroy(_renderer.gameObject);
            _renderer = null;
        }

        private SpriteRenderer CreateMark()
        {
            var mark = new GameObject("Quest mark");
            mark.transform.SetParent(_character.Graphics, false);
            mark.transform.localPosition = _settings.markOffset;
            var renderer = mark.AddComponent<SpriteRenderer>();
            renderer.sprite = _settings.markIcon;
            var body = _character.Graphics.GetComponentInChildren<SpriteRenderer>();
            renderer.sortingLayerID = body.sortingLayerID;
            renderer.sortingOrder = body.sortingOrder + 100;
            return renderer;
        }
    }
}
