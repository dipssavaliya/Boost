from fastapi import APIRouter, Depends, Query

from ..account.service import load_profile
from ..auth import CurrentUser, current_user
from ..common.model import ApiModel
from ..store import Store, get_store
from .models import ListChange, ListIn, OrderIn, StepChange, StepIn, Summary, Task, TaskChange, TaskIn, TaskList, View
from .service import Tasks

router = APIRouter(prefix="/api", tags=["tasks"])


def tasks_for(user: CurrentUser = Depends(current_user), store: Store = Depends(get_store)) -> Tasks:
    profile = load_profile(store, user)
    return Tasks(store, user.uid, profile.time_zone)


class ChangeResult(ApiModel):
    task: Task
    next: Task | None = None


class StepsIn(ApiModel):
    steps: list[StepIn]


@router.get("/lists", response_model=list[TaskList])
def lists(tasks: Tasks = Depends(tasks_for)):
    return tasks.lists()


@router.post("/lists", response_model=TaskList, status_code=201)
def add_list(data: ListIn, tasks: Tasks = Depends(tasks_for)):
    return tasks.add_list(data)


@router.patch("/lists/{list_id}", response_model=TaskList)
def change_list(list_id: str, change: ListChange, tasks: Tasks = Depends(tasks_for)):
    return tasks.change_list(list_id, change.to_doc(exclude_unset=True))


@router.delete("/lists/{list_id}", status_code=204)
def remove_list(
    list_id: str,
    with_tasks: bool = Query(default=False, alias="withTasks"),
    tasks: Tasks = Depends(tasks_for),
):
    tasks.remove_list(list_id, with_tasks)


@router.get("/tasks/summary", response_model=Summary)
def summary(tasks: Tasks = Depends(tasks_for)):
    return tasks.summary()


@router.get("/tasks", response_model=list[Task])
def list_tasks(
    view: View = "today",
    list_id: str | None = Query(default=None, alias="listId"),
    tag: str | None = None,
    tasks: Tasks = Depends(tasks_for),
):
    return tasks.view(view, list_id, tag)


@router.post("/tasks", response_model=Task, status_code=201)
def create_task(data: TaskIn, tasks: Tasks = Depends(tasks_for)):
    return tasks.create(data)


@router.post("/tasks/order", status_code=204)
def order_tasks(data: OrderIn, tasks: Tasks = Depends(tasks_for)):
    tasks.reorder(data.ids)


@router.get("/tasks/{task_id}", response_model=Task)
def get_task(task_id: str, tasks: Tasks = Depends(tasks_for)):
    return tasks.get(task_id)


@router.patch("/tasks/{task_id}", response_model=ChangeResult)
def change_task(task_id: str, change: TaskChange, tasks: Tasks = Depends(tasks_for)):
    task, nxt = tasks.change(task_id, change)
    return ChangeResult(task=task, next=nxt)


@router.delete("/tasks/{task_id}", status_code=204)
def delete_task(task_id: str, tasks: Tasks = Depends(tasks_for)):
    tasks.delete(task_id)


@router.post("/tasks/{task_id}/steps", response_model=Task, status_code=201)
def add_steps(task_id: str, data: StepsIn, tasks: Tasks = Depends(tasks_for)):
    return tasks.add_steps(task_id, data.steps)


@router.post("/tasks/{task_id}/steps/order", response_model=Task)
def order_steps(task_id: str, data: OrderIn, tasks: Tasks = Depends(tasks_for)):
    return tasks.order_steps(task_id, data.ids)


@router.patch("/tasks/{task_id}/steps/{step_id}", response_model=Task)
def change_step(task_id: str, step_id: str, change: StepChange, tasks: Tasks = Depends(tasks_for)):
    return tasks.change_step(task_id, step_id, change)


@router.delete("/tasks/{task_id}/steps/{step_id}", response_model=Task)
def remove_step(task_id: str, step_id: str, tasks: Tasks = Depends(tasks_for)):
    return tasks.remove_step(task_id, step_id)
