using Character;
using Core.Dialogue.Vulcanus;
using Core.Quests;
using Core.Routines;
using Core.Scripting;
using UI.Shared;
using UnityEngine;
using VContainer;

namespace Interaction.Dialogue
{
    public class ShowVulcanusDialogueInteractable : AbstractInteractable
    {
        public override InteractionVerb Verb => InteractionVerb.Talk;

        [SerializeField] private string dialogueId;
        [SerializeField, Tooltip("When set, the character can keep moving while this dialogue is open.")]
        private bool canMoveWhileTalking;
        [Inject] private VulcanusDialogueRunner _dialogue;
        [Inject] private QuestService _quests;
        [Inject] private LuaRuntime _lua;
        [Inject] private QuestSettings _questSettings;
        private NpcQuestMark _questMark;
        private VulcanusDialogueExecutionContext _conversation;
        private GameCharacter _character;
        private GameCharacter Character => _character ??= GetComponentInParent<GameCharacter>();

        public string DialogueId => dialogueId;

        /// <summary>Set while the character has no time to talk, such as a routine character running too late.</summary>
        public bool Busy { get; set; }

        /// <summary>Without a dialogue there is nothing to say, so the character cannot be talked to; nor while busy.</summary>
        public override bool CanInteract => !Busy && !string.IsNullOrWhiteSpace(DialogueToPlay(out _, out _)) && base.CanInteract;

        /// <summary>
        /// What talking now plays: the dialogue of a quest objective for this character first, then the one its routine
        /// set, otherwise the character's own (the first <see cref="CharacterDefinition.Dialogues"/> entry whose condition
        /// holds). A routine that says nothing to say silences the character's own dialogues too. The routine's choice is
        /// never overwritten, so the character returns to it afterwards.
        /// </summary>
        private bool _silent;

        private void Start() => EnsureQuestMark();

        protected override void OnEnable()
        {
            base.OnEnable();
            EnsureQuestMark();
        }

        protected override void OnDisable()
        {
            DisposeQuestMark();
            base.OnDisable();
        }

        private void EnsureQuestMark()
        {
            if (_questMark != null || _quests == null || !Character) return;
            _questMark = new NpcQuestMark(Character, _quests, _questSettings);
        }

        private void DisposeQuestMark()
        {
            _questMark?.Dispose();
            _questMark = null;
        }

        private string DialogueToPlay(out QuestConversation quest, out string source)
        {
            quest = Character ? _quests.FindConversation(Character.CharacterId) : null;
            source = null;
            if (!string.IsNullOrEmpty(quest?.DialogueId))
            {
                source = $"Source: quest {quest.QuestId}, objective {quest.Objective.Id}";
                return quest.DialogueId;
            }
            if (!string.IsNullOrEmpty(dialogueId))
            {
                source = "Source: routine or prefab";
                return dialogueId;
            }
            if (_silent || !Character || !Character.Definition) return null;
            var index = Character.Definition.DialogueIndexFor(_lua.Conditions.EvaluateCondition);
            if (index < 0) return null;
            source = $"Source: character dialogues, row {index + 1}";
            return Character.Definition.Dialogues[index].Dialogue;
        }

        /// <summary>
        /// Changes what the character says next, for characters whose routine decides it through the day. A conversation
        /// already running finishes as it started.
        /// </summary>
        public void UseDialogue(RoutineDialogue dialogue)
        {
            dialogueId = dialogue.Id ?? "";
            _silent = dialogue.Silent;
        }

        /// <summary>Whether a conversation started by talking to this character is still running.</summary>
        public bool IsTalking => _conversation != null && _dialogue.ActiveContext == _conversation;

        protected override bool Interact(GameCharacter instigator)
        {
            var runner = _dialogue;
            if (runner.IsDialogueActive)
                return false;

            // The runner stops game time for every dialogue.
            var pause = canMoveWhileTalking ? ScreenPauseMode.None : ScreenPauseMode.Character;
            var id = DialogueToPlay(out var quest, out var source);
            // A quest objective is met only by a conversation that reaches its end.
            if (!runner.StartDialogue(id, instigator, pause, quest == null ? null : () => _quests.CompleteConversation(quest), source))
                return false;
            _conversation = runner.ActiveContext;

            return true;
        }
    }
}
